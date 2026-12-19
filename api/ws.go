package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"

	"local/unfurl/internal/usecase/chat"
	"local/unfurl/internal/usecase/chatfile"
)

// Chat socket limits. The ping keeps a half-open WiFi connection from
// lingering in the member list; the read limit and the text limit are two
// different guards: one bounds a frame, the other bounds a message.
const (
	chatPingInterval = 30 * time.Second
	chatPingTimeout  = 5 * time.Second
	chatWriteTimeout = 5 * time.Second
	chatReadLimit    = 8 << 10
	chatMaxTextRunes = 2000
	chatSendQueue    = 32
)

var errChatQueueFull = errors.New("chat send queue full")

// registerChatRoutes mounts the single room socket at /api/chat/ws.
func registerChatRoutes(engine *gin.Engine, deps Deps) {
	engine.GET("/api/chat/ws", chatSocket(deps))
}

type memberDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type welcomeFrame struct {
	Type    string      `json:"type"` // "welcome"
	Self    memberDTO   `json:"self"`
	Members []memberDTO `json:"members"`
}

type membersFrame struct {
	Type    string      `json:"type"` // "members"
	Members []memberDTO `json:"members"`
	Notice  string      `json:"notice,omitempty"`
}

type messageFrame struct {
	Type string    `json:"type"` // "message"
	Kind string    `json:"kind"` // "text" or "file"
	ID   string    `json:"id"`
	From memberDTO `json:"from"`
	Text string    `json:"text,omitempty"`
	File *fileDTO  `json:"file,omitempty"`
	TS   int64     `json:"ts"`
}

// fileDTO 只描述文件，不承载文件内容：存储和下载都不归这个端点管。
type fileDTO struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Mime string `json:"mime"`
	URL  string `json:"url"`
}

type errorFrame struct {
	Type    string `json:"type"` // "error"
	Code    string `json:"code"`
	Message string `json:"message"`
}

type incomingFrame struct {
	Type   string `json:"type"` // "message", "ping" or "rename"
	Kind   string `json:"kind"` // "text" or "file"
	Text   string `json:"text"`
	FileID string `json:"fileId"` // file messages only
	Name   string `json:"name"`   // rename only
}

type pongFrame struct {
	Type string `json:"type"` // "pong"
}

// chatSocket upgrades one connection and runs its read loop until it ends.
// Writing happens on a separate goroutine per connection, so a stalled peer
// never blocks a broadcast.
func chatSocket(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		// 握手失败仍返回 JSON 信封：普通 HTTP 客户端要能看懂。
		if !strings.EqualFold(c.GetHeader("Upgrade"), "websocket") {
			abortWithError(c, http.StatusBadRequest, CodeBadRequest, "websocket upgrade required")
			return
		}
		id := c.Query("id")
		if !chat.ValidID(id) {
			abortWithError(c, http.StatusBadRequest, CodeBadRequest, "id must be 8-64 letters, digits or hyphens")
			return
		}
		name := strings.TrimSpace(c.Query("name"))
		if !chat.ValidName(name) {
			abortWithError(c, http.StatusBadRequest, CodeBadRequest, "name must be 1-24 characters")
			return
		}

		conn, err := websocket.Accept(c.Writer, c.Request, &websocket.AcceptOptions{
			// Wails 窗口的 origin 和请求 Host 不同源（macOS 是 wails://，
			// Windows 是 http://wails.localhost）；现有 CORS 已经全开，这里
			// 保持同一种信任模型，不另做白名单。
			InsecureSkipVerify: true,
		})
		if err != nil {
			// Accept 已经写过响应，只能记录。
			slog.Warn("chat accept failed", "err", err)
			return
		}
		conn.SetReadLimit(chatReadLimit)

		ws := newWSConn(conn)

		members, replaced, err := deps.Chat.Join(id, name, ws)
		if err != nil {
			// 满员不靠握手状态码：浏览器读不到它，只能收帧。
			writeChatError(conn, "chat_full", "房间已满")
			ws.Close(chat.CloseRoomFull, "room full")
			return
		}

		defer func() {
			if r := recover(); r != nil {
				slog.Error("chat handler panic", "panic", r)
			}
			ws.Close(int(websocket.StatusNormalClosure), "")
		}()
		defer func() {
			left, changed := deps.Chat.Leave(id, ws)
			if changed {
				broadcastMembers(deps.Chat, left, name+" 离开了聊天")
			}
		}()

		if err := ws.Send(encodeFrame(welcomeFrame{
			Type:    "welcome",
			Self:    newMemberDTO(chat.Member{ID: id, Name: name}),
			Members: membersToDTO(members),
		})); err != nil {
			slog.Debug("chat welcome send failed", "err", err)
			return
		}

		notice := ""
		if !replaced {
			notice = name + " 加入了聊天"
		}
		broadcastMembers(deps.Chat, members, notice)

		stopPing := startChatPing(conn)
		defer stopPing()

		baseURL := localFileBaseURL(c, deps.LANHost)
		readChatMessages(deps.Chat, deps.ChatFiles, conn, ws, id, &name, baseURL)
	}
}

// readChatMessages reads frames until the connection ends. A bad frame gets an
// error frame back and keeps the connection; a write failure ends the loop.
func readChatMessages(hub *chat.Hub, files *chatfile.Service, conn *websocket.Conn, ws *wsConn, id string, name *string, baseURL string) {
	for {
		typ, data, err := conn.Read(context.Background())
		if err != nil {
			return
		}
		if typ != websocket.MessageText {
			continue
		}

		var incoming incomingFrame
		if err := json.Unmarshal(data, &incoming); err != nil {
			if !sendChatError(ws, "chat_bad_message", "消息格式不对") {
				return
			}
			continue
		}

		if incoming.Type == "ping" {
			payload := encodeFrame(pongFrame{Type: "pong"})
			if payload == nil || ws.Send(payload) != nil {
				return
			}
			continue
		}
		// 改名走原连接：不重连，后面的消息和离开提示都用新名字。
		if incoming.Type == "rename" {
			next := strings.TrimSpace(incoming.Name)
			if !chat.ValidName(next) {
				if !sendChatError(ws, "chat_bad_message", "昵称不合法") {
					return
				}
				continue
			}
			members, changed := hub.Rename(id, ws, next)
			if changed {
				*name = next
				broadcastMembers(hub, members, "")
			}
			continue
		}
		frame, frameErr := newMessageFrame(id, *name, incoming, files, baseURL)
		if frameErr != nil {
			if !sendChatError(ws, frameErr.code, frameErr.message) {
				return
			}
			continue
		}

		payload := encodeFrame(frame)
		if payload == nil {
			return
		}

		members, changed := hub.Broadcast(payload)
		if changed {
			broadcastMembers(hub, members, "")
		}
	}
}

// newMessageFrame validates one incoming message and fills the server-owned
// fields. File messages name a ready file by id; the server looks up its
// metadata and builds the LAN URL itself.
func newMessageFrame(id, name string, in incomingFrame, files *chatfile.Service, baseURL string) (messageFrame, *chatFrameError) {
	frame := messageFrame{
		Type: "message",
		Kind: in.Kind,
		ID:   newFrameID(),
		From: newMemberDTO(chat.Member{ID: id, Name: name}),
		TS:   time.Now().UnixMilli(),
	}

	switch in.Kind {
	case "text":
		text := strings.TrimSpace(in.Text)
		if text == "" || utf8.RuneCountInString(text) > chatMaxTextRunes {
			return messageFrame{}, &chatFrameError{code: "chat_bad_message", message: "消息格式不对"}
		}
		frame.Text = text
	case "file":
		if !chatfile.ValidID(in.FileID) {
			return messageFrame{}, &chatFrameError{code: "chat_bad_message", message: "消息格式不对"}
		}
		file, err := files.ReadyFile(in.FileID)
		if err != nil {
			return messageFrame{}, &chatFrameError{code: "chat_file_missing", message: "文件还没准备好"}
		}
		frame.File = &fileDTO{
			Name: file.Name,
			Size: file.Size,
			Mime: file.Mime,
			URL:  baseURL + "/api/chat/files/" + file.ID + "/content",
		}
	default:
		return messageFrame{}, &chatFrameError{code: "chat_bad_message", message: "消息格式不对"}
	}

	return frame, nil
}

// chatFrameError is a protocol error for one incoming frame.
type chatFrameError struct {
	code    string
	message string
}

// localFileBaseURL builds the origin other LAN devices use to download from
// this process. The handshake Host may be the 127.0.0.1 loopback used by the
// Wails window, so the host comes from LANHost when available; the port still
// comes from the request.
func localFileBaseURL(c *gin.Context, lanHost func() (string, bool)) string {
	host, port, err := net.SplitHostPort(c.Request.Host)
	if err != nil {
		host = c.Request.Host
		port = "80"
	}
	if port == "" {
		port = "80"
	}
	if lanHost != nil {
		if ip, ok := lanHost(); ok && ip != "" {
			host = ip
		}
	}
	if host == "" {
		host = "127.0.0.1"
	}
	return "http://" + net.JoinHostPort(host, port)
}

// startChatPing pings the peer every chatPingInterval and closes the
// connection on the first failure. The returned function stops the loop.
func startChatPing(conn *websocket.Conn) func() {
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		ticker := time.NewTicker(chatPingInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				pingCtx, pingCancel := context.WithTimeout(ctx, chatPingTimeout)
				err := conn.Ping(pingCtx)
				pingCancel()
				if err != nil {
					slog.Debug("chat ping failed", "err", err)
					closeChatConn(conn)
					return
				}
			}
		}
	}()
	return cancel
}

// wsConn is the write side of one connection. Send never blocks: a full queue
// reports an error so the Hub can drop the peer.
type wsConn struct {
	conn   *websocket.Conn
	send   chan []byte
	mu     sync.Mutex
	closed bool
}

func newWSConn(conn *websocket.Conn) *wsConn {
	w := &wsConn{conn: conn, send: make(chan []byte, chatSendQueue)}
	go w.writeLoop()
	return w
}

func (w *wsConn) Send(payload []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		return errChatQueueFull
	}
	select {
	case w.send <- payload:
		return nil
	default:
		return errChatQueueFull
	}
}

// Close stops the writer and asks for a close handshake in the background.
// coder/websocket's Close waits up to 5s for the peer, which must never hold
// up a broadcast or a shutdown.
func (w *wsConn) Close(code int, reason string) {
	w.mu.Lock()
	if w.closed {
		w.mu.Unlock()
		return
	}
	w.closed = true
	close(w.send)
	w.mu.Unlock()

	go func() {
		if err := w.conn.Close(websocket.StatusCode(code), reason); err != nil {
			slog.Debug("chat connection close", "code", code, "err", err)
		}
	}()
}

func (w *wsConn) writeLoop() {
	for payload := range w.send {
		ctx, cancel := context.WithTimeout(context.Background(), chatWriteTimeout)
		err := w.conn.Write(ctx, websocket.MessageText, payload)
		cancel()
		if err != nil {
			slog.Debug("chat write failed", "err", err)
			closeChatConn(w.conn)
			return
		}
	}
}

// broadcastMembers fans the member list out to the room. A drop it triggers is
// picked up by the next broadcast, so the result is deliberately ignored here.
func broadcastMembers(hub *chat.Hub, members []chat.Member, notice string) {
	payload := encodeFrame(membersFrame{
		Type:    "members",
		Members: membersToDTO(members),
		Notice:  notice,
	})
	if payload == nil {
		return
	}
	hub.Broadcast(payload)
}

// sendChatError queues an error frame and reports whether it went out.
func sendChatError(ws *wsConn, code, message string) bool {
	payload := encodeFrame(errorFrame{Type: "error", Code: code, Message: message})
	if payload == nil {
		return false
	}
	return ws.Send(payload) == nil
}

// writeChatError writes one error frame synchronously. Used before a
// connection has a writer goroutine or before it is closed.
func writeChatError(conn *websocket.Conn, code, message string) {
	ctx, cancel := context.WithTimeout(context.Background(), chatWriteTimeout)
	defer cancel()

	payload := encodeFrame(errorFrame{Type: "error", Code: code, Message: message})
	if payload == nil {
		return
	}
	if err := conn.Write(ctx, websocket.MessageText, payload); err != nil {
		slog.Debug("chat error frame write failed", "err", err)
	}
}

func closeChatConn(conn *websocket.Conn) {
	if err := conn.CloseNow(); err != nil {
		slog.Debug("chat connection close now", "err", err)
	}
}

func encodeFrame(v any) []byte {
	data, err := json.Marshal(v)
	if err != nil {
		slog.Error("chat frame encode", "err", err)
		return nil
	}
	return data
}

func membersToDTO(members []chat.Member) []memberDTO {
	out := make([]memberDTO, 0, len(members))
	for _, m := range members {
		out = append(out, newMemberDTO(m))
	}
	return out
}

func newMemberDTO(m chat.Member) memberDTO {
	return memberDTO{ID: m.ID, Name: m.Name}
}

// newFrameID gives each message a server-side id. The client never supplies
// one, so it cannot collide with or impersonate another message.
func newFrameID() string {
	var buf [8]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return time.Now().Format("150405.000000")
	}
	return hex.EncodeToString(buf[:])
}
