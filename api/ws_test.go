package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"local/unfurl/internal/usecase/chat"
)

// chatServer starts the real router on a real port: upgrading needs an
// http.Hijacker, which httptest.ResponseRecorder does not provide.
func chatServer(t *testing.T, maxClients int) (*httptest.Server, *chat.Hub) {
	t.Helper()
	hub := chat.NewHub(maxClients)
	server := httptest.NewServer(NewRouter(http.NotFoundHandler(), Deps{Chat: hub}))
	t.Cleanup(server.Close)
	return server, hub
}

func dialChat(t *testing.T, server *httptest.Server, id, name string) *websocket.Conn {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") +
		"/api/chat/ws?id=" + url.QueryEscape(id) + "&name=" + url.QueryEscape(name)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("dial %s: %v", wsURL, err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	return conn
}

func readFrame[T any](t *testing.T, conn *websocket.Conn) T {
	t.Helper()
	var frame T

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if err := json.Unmarshal(data, &frame); err != nil {
		t.Fatalf("decode %q: %v", data, err)
	}
	return frame
}

func writeFrame(t *testing.T, conn *websocket.Conn, payload string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := conn.Write(ctx, websocket.MessageText, []byte(payload)); err != nil {
		t.Fatalf("write %q: %v", payload, err)
	}
}

// readCloseCode reads until the connection closes and returns its status.
func readCloseCode(t *testing.T, conn *websocket.Conn) websocket.StatusCode {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	for {
		if _, _, err := conn.Read(ctx); err != nil {
			return websocket.CloseStatus(err)
		}
	}
}

func TestChatSocketDeliversMessages(t *testing.T) {
	server, _ := chatServer(t, 20)

	a := dialChat(t, server, "client-a", "甲")
	welcome := readFrame[welcomeFrame](t, a)
	if welcome.Type != "welcome" || welcome.Self.ID != "client-a" || welcome.Self.Name != "甲" {
		t.Fatalf("welcome = %+v", welcome)
	}
	if len(welcome.Members) != 1 {
		t.Fatalf("welcome members = %+v", welcome.Members)
	}
	readFrame[membersFrame](t, a)

	b := dialChat(t, server, "client-b", "乙")
	readFrame[welcomeFrame](t, b)
	joined := readFrame[membersFrame](t, b)
	if len(joined.Members) != 2 {
		t.Fatalf("members for b = %+v", joined.Members)
	}
	seenByA := readFrame[membersFrame](t, a)
	if len(seenByA.Members) != 2 {
		t.Fatalf("members for a = %+v", seenByA.Members)
	}
	if seenByA.Notice != "乙 加入了聊天" {
		t.Fatalf("join notice = %q", seenByA.Notice)
	}

	writeFrame(t, a, `{"type":"message","kind":"text","text":"你好"}`)

	for name, conn := range map[string]*websocket.Conn{"a": a, "b": b} {
		msg := readFrame[messageFrame](t, conn)
		if msg.Type != "message" || msg.Kind != "text" || msg.From.ID != "client-a" || msg.Text != "你好" {
			t.Fatalf("message for %s = %+v", name, msg)
		}
		if msg.TS <= 0 {
			t.Fatalf("message ts = %d", msg.TS)
		}
	}
}

func TestChatSocketRequiresUpgrade(t *testing.T) {
	server, _ := chatServer(t, 20)

	resp, err := http.Get(server.URL + "/api/chat/ws?id=client-a&name=" + url.QueryEscape("甲"))
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusBadRequest)
	}

	var body errorResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Error.Code != CodeBadRequest {
		t.Fatalf("code = %q, want %q", body.Error.Code, CodeBadRequest)
	}
}

func TestChatSocketRejectsBadName(t *testing.T) {
	server, _ := chatServer(t, 20)

	resp, err := http.Get(server.URL + "/api/chat/ws?id=client-a&name=%20%20")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusBadRequest)
	}
}

func TestChatSocketRejectsBadID(t *testing.T) {
	server, _ := chatServer(t, 20)

	resp, err := http.Get(server.URL + "/api/chat/ws?id=short&name=" + url.QueryEscape("甲"))
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusBadRequest)
	}
}

func TestChatSocketFull(t *testing.T) {
	server, _ := chatServer(t, 1)

	first := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, first)
	readFrame[membersFrame](t, first)

	second := dialChat(t, server, "client-b", "乙")
	full := readFrame[errorFrame](t, second)
	if full.Code != "chat_full" {
		t.Fatalf("error frame = %+v", full)
	}
	if code := readCloseCode(t, second); code != chat.CloseRoomFull {
		t.Fatalf("close code = %d, want %d", code, chat.CloseRoomFull)
	}
}

func TestChatSocketReplaced(t *testing.T) {
	server, _ := chatServer(t, 20)

	old := dialChat(t, server, "client-a", "旧名")
	readFrame[welcomeFrame](t, old)
	readFrame[membersFrame](t, old)

	current := dialChat(t, server, "client-a", "新名")
	welcome := readFrame[welcomeFrame](t, current)
	if welcome.Self.Name != "新名" {
		t.Fatalf("welcome = %+v", welcome)
	}
	members := readFrame[membersFrame](t, current)
	if len(members.Members) != 1 || members.Members[0].Name != "新名" {
		t.Fatalf("members = %+v, want the new name only", members.Members)
	}
	if code := readCloseCode(t, old); code != chat.CloseReplaced {
		t.Fatalf("old close code = %d, want %d", code, chat.CloseReplaced)
	}
}

func TestChatSocketRejectsBadFrames(t *testing.T) {
	server, _ := chatServer(t, 20)

	conn := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, conn)
	readFrame[membersFrame](t, conn)

	bad := []string{
		"not json",
		`{"type":"join"}`,
		`{"type":"message","kind":"text","text":"   "}`,
		`{"type":"message","text":"缺 kind"}`,
		`{"type":"message","kind":"video"}`,
		`{"type":"message","kind":"text","text":"` + strings.Repeat("字", 2001) + `"}`,
	}
	for _, payload := range bad {
		writeFrame(t, conn, payload)
		frame := readFrame[errorFrame](t, conn)
		if frame.Code != "chat_bad_message" {
			t.Fatalf("payload %q error frame = %+v", payload, frame)
		}
	}

	writeFrame(t, conn, `{"type":"message","kind":"text","text":"还活着"}`)
	msg := readFrame[messageFrame](t, conn)
	if msg.Text != "还活着" {
		t.Fatalf("message after errors = %+v", msg)
	}
}

func TestChatSocketHubClose(t *testing.T) {
	server, hub := chatServer(t, 20)

	conn := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, conn)
	readFrame[membersFrame](t, conn)

	hub.Close()

	if code := readCloseCode(t, conn); code != chat.CloseGoingAway {
		t.Fatalf("close code = %d, want %d", code, chat.CloseGoingAway)
	}
}

func TestChatSocketPingPong(t *testing.T) {
	server, _ := chatServer(t, 20)

	conn := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, conn)
	readFrame[membersFrame](t, conn)

	writeFrame(t, conn, `{"type":"ping"}`)

	pong := readFrame[map[string]string](t, conn)
	if pong["type"] != "pong" {
		t.Fatalf("pong frame = %+v", pong)
	}

	writeFrame(t, conn, `{"type":"message","kind":"text","text":"还在"}`)
	msg := readFrame[messageFrame](t, conn)
	if msg.Text != "还在" {
		t.Fatalf("message after ping = %+v", msg)
	}
}

func TestChatSocketLeaveNotice(t *testing.T) {
	server, _ := chatServer(t, 20)

	a := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, a)
	readFrame[membersFrame](t, a)

	b := dialChat(t, server, "client-b", "乙")
	readFrame[welcomeFrame](t, b)
	readFrame[membersFrame](t, b)
	readFrame[membersFrame](t, a)

	if err := b.Close(websocket.StatusNormalClosure, ""); err != nil {
		t.Fatalf("close b: %v", err)
	}

	left := readFrame[membersFrame](t, a)
	if len(left.Members) != 1 || left.Members[0].Name != "甲" {
		t.Fatalf("members after leave = %+v", left.Members)
	}
	if left.Notice != "乙 离开了聊天" {
		t.Fatalf("notice = %q", left.Notice)
	}
}

func TestChatSocketRejectsBadFile(t *testing.T) {
	server, _ := chatServer(t, 20)

	conn := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, conn)
	readFrame[membersFrame](t, conn)

	bad := []string{
		`{"type":"message","kind":"file"}`,
		`{"type":"message","kind":"file","file":{"name":"a.png","size":1,"mime":"image/png"}}`,
		`{"type":"message","kind":"file","file":{"name":"a.png","size":1,"mime":"image/png","url":"ftp://host/a"}}`,
		`{"type":"message","kind":"file","file":{"name":"","size":1,"mime":"image/png","url":"http://host/a"}}`,
		`{"type":"message","kind":"file","file":{"name":"a.png","size":-1,"mime":"image/png","url":"http://host/a"}}`,
	}
	for _, payload := range bad {
		writeFrame(t, conn, payload)
		frame := readFrame[errorFrame](t, conn)
		if frame.Code != "chat_bad_message" {
			t.Fatalf("payload %q error frame = %+v", payload, frame)
		}
	}
}

func TestChatSocketRename(t *testing.T) {
	server, _ := chatServer(t, 20)

	a := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, a)
	readFrame[membersFrame](t, a)

	b := dialChat(t, server, "client-b", "乙")
	readFrame[welcomeFrame](t, b)
	readFrame[membersFrame](t, b)
	readFrame[membersFrame](t, a)

	writeFrame(t, a, `{"type":"rename","name":"甲改"}`)

	for name, conn := range map[string]*websocket.Conn{"a": a, "b": b} {
		frame := readFrame[membersFrame](t, conn)
		if frame.Notice != "" {
			t.Fatalf("rename notice for %s = %q, want none", name, frame.Notice)
		}
		renamed := false
		for _, member := range frame.Members {
			if member.ID == "client-a" && member.Name == "甲改" {
				renamed = true
			}
		}
		if !renamed {
			t.Fatalf("members for %s = %+v, want renamed member", name, frame.Members)
		}
	}

	writeFrame(t, a, `{"type":"message","kind":"text","text":"改名后"}`)
	for name, conn := range map[string]*websocket.Conn{"a": a, "b": b} {
		msg := readFrame[messageFrame](t, conn)
		if msg.From.ID != "client-a" || msg.From.Name != "甲改" {
			t.Fatalf("message for %s from = %+v, want the new name", name, msg.From)
		}
	}
}

func TestChatSocketRenameRejectsBadName(t *testing.T) {
	server, _ := chatServer(t, 20)

	a := dialChat(t, server, "client-a", "甲")
	readFrame[welcomeFrame](t, a)
	readFrame[membersFrame](t, a)

	writeFrame(t, a, `{"type":"rename","name":"  "}`)
	errFrame := readFrame[errorFrame](t, a)
	if errFrame.Code != "chat_bad_message" {
		t.Fatalf("error frame = %+v, want chat_bad_message", errFrame)
	}

	// 连接还在，后续消息按原名字发出。
	writeFrame(t, a, `{"type":"message","kind":"text","text":"还在"}`)
	msg := readFrame[messageFrame](t, a)
	if msg.From.Name != "甲" {
		t.Fatalf("message from = %+v, want the original name", msg.From)
	}
}
