package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"local/unfurl/internal/usecase/trackpad"
)

type stubTrackpadInput struct {
	supported bool
	trusted   bool

	mu             sync.Mutex
	moves          [][2]int
	scrolls        [][2]int
	zooms          []int
	clicks         []string
	downs          []string
	ups            []string
	keys           []string
	textRuns       int
	displaysAsleep bool
	wakeCalls      int
}

type stubTrackpadCalls struct {
	moves     [][2]int
	scrolls   [][2]int
	zooms     []int
	clicks    []string
	downs     []string
	ups       []string
	keys      []string
	textRuns  int
	wakeCalls int
}

func (s *stubTrackpadInput) Supported() bool { return s.supported }
func (s *stubTrackpadInput) Trusted() bool   { return s.trusted }
func (s *stubTrackpadInput) OpenAccessibilitySettings() error {
	return nil
}

func (s *stubTrackpadInput) AllDisplaysAsleep() (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.displaysAsleep, nil
}

func (s *stubTrackpadInput) DeclareUserActivity() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.wakeCalls++
	s.displaysAsleep = false
	return nil
}

func (s *stubTrackpadInput) MoveRelative(dx, dy int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.moves = append(s.moves, [2]int{dx, dy})
	return nil
}

func (s *stubTrackpadInput) Scroll(dx, dy int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.scrolls = append(s.scrolls, [2]int{dx, dy})
	return nil
}

func (s *stubTrackpadInput) Zoom(dy int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.zooms = append(s.zooms, dy)
	return nil
}

func (s *stubTrackpadInput) Click(button string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clicks = append(s.clicks, button)
	return nil
}

func (s *stubTrackpadInput) MouseDown(button string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.downs = append(s.downs, button)
	return nil
}

func (s *stubTrackpadInput) MouseUp(button string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ups = append(s.ups, button)
	return nil
}

func (s *stubTrackpadInput) TypeText([][]uint16) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.textRuns++
	return nil
}

func (s *stubTrackpadInput) KeyTap(key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.keys = append(s.keys, key)
	return nil
}

func (s *stubTrackpadInput) calls() stubTrackpadCalls {
	s.mu.Lock()
	defer s.mu.Unlock()
	return stubTrackpadCalls{
		moves:     append([][2]int(nil), s.moves...),
		scrolls:   append([][2]int(nil), s.scrolls...),
		zooms:     append([]int(nil), s.zooms...),
		clicks:    append([]string(nil), s.clicks...),
		downs:     append([]string(nil), s.downs...),
		ups:       append([]string(nil), s.ups...),
		keys:      append([]string(nil), s.keys...),
		textRuns:  s.textRuns,
		wakeCalls: s.wakeCalls,
	}
}

func newTestTrackpadService(input *stubTrackpadInput) *trackpad.Service {
	svc := trackpad.New(input)
	if _, err := svc.Refresh(); err != nil {
		panic(err)
	}
	return svc
}

func newTrackpadServer(t *testing.T, input *stubTrackpadInput) (*httptest.Server, *trackpad.Service) {
	t.Helper()
	svc := newTestTrackpadService(input)
	server := httptest.NewServer(NewRouter(http.NotFoundHandler(), Deps{Trackpad: svc}))
	t.Cleanup(server.Close)
	return server, svc
}

func dialTrackpad(t *testing.T, server *httptest.Server, opts *websocket.DialOptions) *websocket.Conn {
	t.Helper()
	return dialTrackpadAt(t, server, "/api/trackpad/ws", opts)
}

func dialTrackpadAt(t *testing.T, server *httptest.Server, path string, opts *websocket.DialOptions) *websocket.Conn {
	t.Helper()
	url := "ws" + strings.TrimPrefix(server.URL, "http") + path
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, url, opts)
	if err != nil {
		t.Fatalf("dial %s: %v", url, err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	return conn
}

func TestTrackpadCheckEndpointRefreshesPermission(t *testing.T) {
	input := &stubTrackpadInput{supported: true, trusted: false}
	svc := trackpad.New(input)
	engine := NewRouter(http.NotFoundHandler(), Deps{Trackpad: svc})

	check := func() trackpadStatusDTO {
		t.Helper()
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/trackpad/check", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("check status = %d, body = %s", rec.Code, rec.Body.String())
		}
		var body trackpadStatusDTO
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode check: %v", err)
		}
		return body
	}

	if got := check(); !got.Supported || got.Trusted || got.Running {
		t.Fatalf("untrusted check = %+v", got)
	}
	input.trusted = true
	if got := check(); !got.Supported || !got.Trusted || !got.Running {
		t.Fatalf("trusted check = %+v", got)
	}
	input.trusted = false
	if got := check(); got.Trusted || got.Running {
		t.Fatalf("revoked check = %+v", got)
	}

	input.supported = false
	input.trusted = true
	if got := check(); got.Supported || got.Trusted || got.Running {
		t.Fatalf("unsupported check = %+v", got)
	}
}

func TestCapabilityEndpointReportsTrackpadSupport(t *testing.T) {
	engine := NewRouter(http.NotFoundHandler(), Deps{
		Trackpad: trackpad.New(&stubTrackpadInput{supported: true, trusted: false}),
	})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/capabilities", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	var body capabilitiesDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !body.Trackpad {
		t.Fatal("trackpad capability = false, want true")
	}

	engine = NewRouter(http.NotFoundHandler(), Deps{
		Trackpad: trackpad.New(&stubTrackpadInput{supported: false}),
	})
	rec = httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/capabilities", nil))
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode unsupported: %v", err)
	}
	if body.Trackpad {
		t.Fatal("unsupported trackpad capability = true")
	}
}

func TestTrackpadSocketRequiresPermission(t *testing.T) {
	server, _ := newTrackpadServer(t, &stubTrackpadInput{supported: true, trusted: false})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/trackpad/ws", nil)
	NewRouter(http.NotFoundHandler(), Deps{Trackpad: mustTrackpadService(t, false)}).ServeHTTP(rec, req)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
	}
	if got := decodeError(t, rec).Code; got != CodeTrackpadPermissionRequired {
		t.Fatalf("code = %q, want %q", got, CodeTrackpadPermissionRequired)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, resp, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/api/trackpad/ws", nil)
	if err == nil {
		t.Fatal("websocket dial without permission succeeded")
	}
	if resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("dial response = %+v, err = %v", resp, err)
	}
}

func mustTrackpadService(t *testing.T, trusted bool) *trackpad.Service {
	t.Helper()
	svc := trackpad.New(&stubTrackpadInput{supported: true, trusted: trusted})
	if _, err := svc.Refresh(); err != nil {
		t.Fatalf("refresh: %v", err)
	}
	return svc
}

func TestTrackpadSocketRequiresUpgradeWhenRunning(t *testing.T) {
	server, _ := newTrackpadServer(t, &stubTrackpadInput{supported: true, trusted: true})
	resp, err := http.Get(server.URL + "/api/trackpad/ws")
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

func TestWebSocketOriginAllowed(t *testing.T) {
	cases := []struct {
		name   string
		origin string
		want   bool
	}{
		{"empty", "", true},
		{"same host", "http://192.168.1.10:12138", true},
		{"wails scheme", "wails://wails", true},
		{"wails windows host", "http://wails.localhost", true},
		{"loopback vite", "http://localhost:9245", true},
		{"ipv6 loopback", "http://[::1]:9245", true},
		{"other site", "http://evil.example", false},
		{"null origin", "null", false},
		{"malformed", "://", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "http://192.168.1.10:12138/api/trackpad/ws", nil)
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			if got := websocketOriginAllowed(req); got != tc.want {
				t.Fatalf("origin %q allowed = %v, want %v", tc.origin, got, tc.want)
			}
		})
	}
}

func TestTrackpadSocketRejectsForeignOrigin(t *testing.T) {
	server, _ := newTrackpadServer(t, &stubTrackpadInput{supported: true, trusted: true})
	req, err := http.NewRequest(http.MethodGet, server.URL+"/api/trackpad/ws", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Sec-WebSocket-Version", "13")
	req.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
	req.Header.Set("Origin", "http://evil.example")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusForbidden)
	}
	var body errorResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Error.Code != CodeBadRequest {
		t.Fatalf("code = %q, want %q", body.Error.Code, CodeBadRequest)
	}
}

func TestTrackpadSocketProcessesInputAndAcks(t *testing.T) {
	input := &stubTrackpadInput{supported: true, trusted: true}
	server, _ := newTrackpadServer(t, input)
	conn := dialTrackpad(t, server, nil)

	writeFrame(t, conn, `{"type":"click","button":"left"}`)
	writeFrame(t, conn, `{"type":"move","dx":1,"dy":2}`)
	writeFrame(t, conn, `{"type":"scroll","dx":0,"dy":4}`)
	writeFrame(t, conn, `{"type":"zoom","dy":-3}`)
	writeFrame(t, conn, `{"type":"down","button":"left"}`)
	writeFrame(t, conn, `{"type":"up","button":"left"}`)
	writeFrame(t, conn, `{"type":"text","text":"你好"}`)
	typed := readFrame[typedFrame](t, conn)
	writeFrame(t, conn, `{"type":"key","key":"enter"}`)
	keyed := readFrame[keyedFrame](t, conn)
	writeFrame(t, conn, `{"type":"key","key":"backspace"}`)
	backspaceKeyed := readFrame[keyedFrame](t, conn)
	writeFrame(t, conn, `{"type":"ping"}`)
	pong := readFrame[pongFrame](t, conn)

	if typed.Type != "typed" || typed.Chars != 2 {
		t.Fatalf("typed = %+v, want 2 chars", typed)
	}
	if keyed.Type != "keyed" || keyed.Key != "enter" {
		t.Fatalf("keyed = %+v", keyed)
	}
	if backspaceKeyed.Type != "keyed" || backspaceKeyed.Key != "backspace" {
		t.Fatalf("backspace keyed = %+v", backspaceKeyed)
	}
	if pong.Type != "pong" {
		t.Fatalf("pong = %+v", pong)
	}

	got := input.calls()
	if len(got.clicks) != 1 || got.clicks[0] != "left" {
		t.Fatalf("clicks = %v", got.clicks)
	}
	if len(got.moves) != 1 || got.moves[0] != [2]int{1, 2} {
		t.Fatalf("moves = %v", got.moves)
	}
	if len(got.scrolls) != 1 || got.scrolls[0] != [2]int{0, 4} {
		t.Fatalf("scrolls = %v", got.scrolls)
	}
	if len(got.zooms) != 1 || got.zooms[0] != -3 {
		t.Fatalf("zooms = %v", got.zooms)
	}
	if len(got.downs) != 1 || got.downs[0] != "left" || len(got.ups) != 1 || got.ups[0] != "left" {
		t.Fatalf("downs=%v ups=%v", got.downs, got.ups)
	}
	if len(got.keys) != 2 || got.keys[0] != "enter" || got.keys[1] != "backspace" {
		t.Fatalf("keys = %v", got.keys)
	}
	if got.textRuns != 1 {
		t.Fatalf("text runs = %d, want 1", got.textRuns)
	}
}

func TestTrackpadSocketIgnoresBadMessageWithoutClosing(t *testing.T) {
	cases := []struct {
		name    string
		write   func(t *testing.T, conn *websocket.Conn)
		message string
	}{
		{
			name: "unsupported key",
			write: func(t *testing.T, conn *websocket.Conn) {
				writeFrame(t, conn, `{"type":"key","key":"escape"}`)
			},
			message: "消息格式不对",
		},
		{
			name: "malformed JSON",
			write: func(t *testing.T, conn *websocket.Conn) {
				writeFrame(t, conn, "not json")
			},
			message: "消息格式不对",
		},
		{
			name: "ping with input fields",
			write: func(t *testing.T, conn *websocket.Conn) {
				writeFrame(t, conn, `{"type":"ping","dx":1}`)
			},
			message: "ping 不接受其他字段",
		},
		{
			name: "binary frame",
			write: func(t *testing.T, conn *websocket.Conn) {
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				if err := conn.Write(ctx, websocket.MessageBinary, []byte("binary")); err != nil {
					t.Fatalf("write binary: %v", err)
				}
			},
			message: "只接受文本消息",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			server, _ := newTrackpadServer(t, &stubTrackpadInput{supported: true, trusted: true})
			conn := dialTrackpad(t, server, nil)
			tc.write(t, conn)

			errFrame := readFrame[errorFrame](t, conn)
			if errFrame.Type != "error" ||
				errFrame.Code != "trackpad_bad_message" ||
				errFrame.Message != tc.message {
				t.Fatalf("error frame = %+v", errFrame)
			}

			writeFrame(t, conn, `{"type":"ping"}`)
			if pong := readFrame[pongFrame](t, conn); pong.Type != "pong" {
				t.Fatalf("pong = %+v", pong)
			}
			writeFrame(t, conn, `{"type":"key","key":"enter"}`)
			if keyed := readFrame[keyedFrame](t, conn); keyed.Type != "keyed" || keyed.Key != "enter" {
				t.Fatalf("keyed = %+v", keyed)
			}
		})
	}
}

func TestTrackpadSocketSuppressesInputForDisplayWake(t *testing.T) {
	input := &stubTrackpadInput{supported: true, trusted: true, displaysAsleep: true}
	server, _ := newTrackpadServer(t, input)
	conn := dialTrackpad(t, server, nil)

	writeFrame(t, conn, `{"type":"text","text":"唤醒后重发"}`)
	frame := readFrame[awakeFrame](t, conn)
	if frame.Type != "awake" {
		t.Fatalf("awake frame = %+v", frame)
	}

	got := input.calls()
	if got.textRuns != 0 || len(got.clicks) != 0 || len(got.moves) != 0 {
		t.Fatalf("input injected while display asleep = %+v", got)
	}
	if got.wakeCalls != 1 {
		t.Fatalf("wake calls = %d, want 1", got.wakeCalls)
	}

	writeFrame(t, conn, `{"type":"ping"}`)
	if pong := readFrame[pongFrame](t, conn); pong.Type != "pong" {
		t.Fatalf("pong = %+v", pong)
	}
}

func TestTrackpadSocketControlledRequiresTakeover(t *testing.T) {
	server, _ := newTrackpadServer(t, &stubTrackpadInput{supported: true, trusted: true})
	old := dialTrackpad(t, server, nil)

	blocked := dialTrackpadAt(t, server, "/api/trackpad/ws", nil)
	if code := readCloseCode(t, blocked); int(code) != trackpad.CloseControlled {
		t.Fatalf("blocked close code = %d, want %d", code, trackpad.CloseControlled)
	}

	// 被拒绝的连接不能关闭或干扰原来的控制器。
	writeFrame(t, old, `{"type":"ping"}`)
	if pong := readFrame[pongFrame](t, old); pong.Type != "pong" {
		t.Fatalf("old controller pong = %+v", pong)
	}

	replacement := dialTrackpadAt(t, server, "/api/trackpad/ws?takeover=1", nil)
	if code := readCloseCode(t, old); int(code) != trackpad.CloseReplaced {
		t.Fatalf("old close code = %d, want %d", code, trackpad.CloseReplaced)
	}
	writeFrame(t, replacement, `{"type":"ping"}`)
	if pong := readFrame[pongFrame](t, replacement); pong.Type != "pong" {
		t.Fatalf("replacement controller pong = %+v", pong)
	}
}

func TestTrackpadSocketPermissionRevoked(t *testing.T) {
	input := &stubTrackpadInput{supported: true, trusted: true}
	server, svc := newTrackpadServer(t, input)
	conn := dialTrackpad(t, server, nil)
	writeFrame(t, conn, `{"type":"down","button":"left"}`)
	writeFrame(t, conn, `{"type":"ping"}`)
	readFrame[pongFrame](t, conn)

	input.trusted = false
	status, err := svc.Refresh()
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if status.Running {
		t.Fatalf("status = %+v, want stopped", status)
	}
	if code := readCloseCode(t, conn); int(code) != trackpad.ClosePermission {
		t.Fatalf("close code = %d, want %d", code, trackpad.ClosePermission)
	}
	got := input.calls()
	if len(got.ups) != 1 || got.ups[0] != "left" {
		t.Fatalf("released ups = %v, want [left]", got.ups)
	}
}
