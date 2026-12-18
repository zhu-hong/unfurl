package trackpad

import (
	"errors"
	"strings"
	"sync"
	"testing"
	"unicode/utf16"
	"unicode/utf8"

	domaintrackpad "local/unfurl/internal/domain/trackpad"
)

type fakeInput struct {
	supported bool
	trusted   bool

	moveErr    error
	downErr    error
	upErr      error
	clickErr   error
	textErr    error
	keyErr     error
	displayErr error
	wakeErr    error

	mu             sync.Mutex
	displaysAsleep bool
	wakeCalls      int
	moves          [][2]int
	scrolls        [][2]int
	zooms          []int
	clicks         []string
	downs          []string
	ups            []string
	chunks         [][][]uint16
	keys           []string
}

func (f *fakeInput) Supported() bool { return f.supported }
func (f *fakeInput) Trusted() bool   { return f.trusted }
func (f *fakeInput) OpenAccessibilitySettings() error {
	return nil
}

func (f *fakeInput) AllDisplaysAsleep() (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.displaysAsleep, f.displayErr
}

func (f *fakeInput) DeclareUserActivity() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.wakeCalls++
	if f.wakeErr != nil {
		return f.wakeErr
	}
	f.displaysAsleep = false
	return nil
}

func (f *fakeInput) MoveRelative(dx, dy int) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.moveErr != nil {
		return f.moveErr
	}
	f.moves = append(f.moves, [2]int{dx, dy})
	return nil
}

func (f *fakeInput) Scroll(dx, dy int) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.moveErr != nil {
		return f.moveErr
	}
	f.scrolls = append(f.scrolls, [2]int{dx, dy})
	return nil
}

func (f *fakeInput) Zoom(dy int) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.zooms = append(f.zooms, dy)
	return nil
}

func (f *fakeInput) Click(button string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.clickErr != nil {
		return f.clickErr
	}
	f.clicks = append(f.clicks, button)
	return nil
}

func (f *fakeInput) MouseDown(button string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.downErr != nil {
		return f.downErr
	}
	f.downs = append(f.downs, button)
	return nil
}

func (f *fakeInput) MouseUp(button string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.upErr != nil {
		return f.upErr
	}
	f.ups = append(f.ups, button)
	return nil
}

func (f *fakeInput) TypeText(chunks [][]uint16) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.textErr != nil {
		return f.textErr
	}
	copied := make([][]uint16, 0, len(chunks))
	for _, chunk := range chunks {
		copied = append(copied, append([]uint16(nil), chunk...))
	}
	f.chunks = append(f.chunks, copied)
	return nil
}

func (f *fakeInput) KeyTap(key string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.keyErr != nil {
		return f.keyErr
	}
	f.keys = append(f.keys, key)
	return nil
}

type fakeConn struct {
	mu     sync.Mutex
	sends  int
	code   int
	reason string
	closed bool
}

func (c *fakeConn) Send([]byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sends++
	return nil
}

func (c *fakeConn) Close(code int, reason string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return
	}
	c.closed = true
	c.code = code
	c.reason = reason
}

func (c *fakeConn) closeCode() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.code
}

func (c *fakeConn) isClosed() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.closed
}

func startService(t *testing.T, input *fakeInput) *Service {
	t.Helper()
	svc := New(input)
	status, err := svc.Refresh()
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if !status.Running {
		t.Fatal("service did not start for a trusted input")
	}
	return svc
}

func joinSession(t *testing.T, svc *Service, conn Conn) uint64 {
	t.Helper()
	id, err := svc.Join(conn, false)
	if err != nil {
		t.Fatalf("join: %v", err)
	}
	return id
}

func TestRefreshStartsOnlyWhenSupportedAndTrusted(t *testing.T) {
	input := &fakeInput{supported: true, trusted: false}
	svc := New(input)
	status, err := svc.Refresh()
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if !status.Supported || status.Trusted || status.Running {
		t.Fatalf("status = %+v, want supported and not trusted/running", status)
	}

	input.trusted = true
	status, err = svc.Refresh()
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if !status.Trusted || !status.Running {
		t.Fatalf("status = %+v, want trusted and running", status)
	}

	input.trusted = false
	status, err = svc.Refresh()
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if status.Trusted || status.Running {
		t.Fatalf("status = %+v, want stopped", status)
	}

	unsupported := &fakeInput{supported: false, trusted: true}
	status, err = New(unsupported).Refresh()
	if err != nil {
		t.Fatalf("refresh unsupported: %v", err)
	}
	if status.Supported || status.Trusted || status.Running {
		t.Fatalf("unsupported status = %+v", status)
	}
}

func TestJoinRequiresRunningService(t *testing.T) {
	svc := New(&fakeInput{supported: true, trusted: false})
	if _, err := svc.Join(&fakeConn{}, false); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("join error = %v, want ErrNotRunning", err)
	}
}

func TestJoinControlledDoesNotReplaceCurrent(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	old := &fakeConn{}
	oldID := joinSession(t, svc, old)
	if _, err := svc.Handle(oldID, domaintrackpad.Command{
		Type: domaintrackpad.CommandDown, Button: domaintrackpad.ButtonLeft,
	}); err != nil {
		t.Fatalf("mouse down: %v", err)
	}

	blocked := &fakeConn{}
	if _, err := svc.Join(blocked, false); !errors.Is(err, ErrControlled) {
		t.Fatalf("join error = %v, want ErrControlled", err)
	}
	if len(input.ups) != 0 {
		t.Fatalf("rejected join released buttons: %v", input.ups)
	}
	if old.isClosed() || blocked.isClosed() {
		t.Fatalf("rejected join closed connections: old=%v blocked=%v", old.isClosed(), blocked.isClosed())
	}
	if _, err := svc.Handle(oldID, domaintrackpad.Command{
		Type: domaintrackpad.CommandMove, DX: 1,
	}); err != nil {
		t.Fatalf("old controller lost control: %v", err)
	}
}

func TestJoinTakeoverReleasesPreviousButtonsAndClosesPreviousConn(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	old := &fakeConn{}
	oldID := joinSession(t, svc, old)
	if _, err := svc.Handle(oldID, domaintrackpad.Command{
		Type: domaintrackpad.CommandDown, Button: domaintrackpad.ButtonLeft,
	}); err != nil {
		t.Fatalf("mouse down: %v", err)
	}

	current := &fakeConn{}
	newID, err := svc.Join(current, true)
	if err != nil {
		t.Fatalf("takeover join: %v", err)
	}
	if newID == oldID {
		t.Fatalf("new session id = old id %d", newID)
	}
	if got := input.ups; len(got) != 1 || got[0] != "left" {
		t.Fatalf("released buttons = %v, want [left]", got)
	}
	if !old.isClosed() || old.closeCode() != CloseReplaced {
		t.Fatalf("old conn closed=%v code=%d, want %d", old.isClosed(), old.closeCode(), CloseReplaced)
	}

	if _, err := svc.Handle(oldID, domaintrackpad.Command{Type: domaintrackpad.CommandMove, DX: 1}); !errors.Is(err, ErrSuperseded) {
		t.Fatalf("old session handle error = %v, want ErrSuperseded", err)
	}
}

func TestLeaveDoesNotReleaseButtonsOfReplacement(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	oldID := joinSession(t, svc, &fakeConn{})
	newConn := &fakeConn{}
	newID, err := svc.Join(newConn, true)
	if err != nil {
		t.Fatalf("takeover join: %v", err)
	}
	if _, err := svc.Handle(newID, domaintrackpad.Command{
		Type: domaintrackpad.CommandDown, Button: domaintrackpad.ButtonRight,
	}); err != nil {
		t.Fatalf("mouse down: %v", err)
	}

	if err := svc.Leave(oldID); err != nil {
		t.Fatalf("leave old: %v", err)
	}
	if len(input.ups) != 0 {
		t.Fatalf("leaving replaced session released %v", input.ups)
	}
	if err := svc.Leave(newID); err != nil {
		t.Fatalf("leave current: %v", err)
	}
	if got := input.ups; len(got) != 1 || got[0] != "right" {
		t.Fatalf("release after leave = %v, want [right]", got)
	}
	if newConn.isClosed() {
		t.Fatal("Leave closed the current connection")
	}
}

func TestHandleAccumulatesFractionalMoveScrollAndZoom(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	id := joinSession(t, svc, &fakeConn{})

	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandMove, DX: 0.4, DY: 0.6}); err != nil {
		t.Fatalf("move: %v", err)
	}
	if len(input.moves) != 0 {
		t.Fatalf("fractional move emitted %v", input.moves)
	}
	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandMove, DX: 0.7}); err != nil {
		t.Fatalf("move: %v", err)
	}
	if len(input.moves) != 1 || input.moves[0] != [2]int{1, 0} {
		t.Fatalf("moves = %v, want [[1 0]]", input.moves)
	}

	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandScroll, DX: 0.6, DY: 0.5}); err != nil {
		t.Fatalf("scroll: %v", err)
	}
	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandScroll, DX: 0.6, DY: 0.6}); err != nil {
		t.Fatalf("scroll: %v", err)
	}
	if len(input.scrolls) != 1 || input.scrolls[0] != [2]int{1, 1} {
		t.Fatalf("scrolls = %v, want [[1 1]]", input.scrolls)
	}

	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandZoom, DY: 0.6}); err != nil {
		t.Fatalf("zoom: %v", err)
	}
	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandZoom, DY: 0.6}); err != nil {
		t.Fatalf("zoom: %v", err)
	}
	if len(input.zooms) != 1 || input.zooms[0] != 1 {
		t.Fatalf("zooms = %v, want [1]", input.zooms)
	}
}

func TestClickAndButtonEdges(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	id := joinSession(t, svc, &fakeConn{})

	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandClick, Button: domaintrackpad.ButtonLeft}); err != nil {
		t.Fatalf("click: %v", err)
	}
	down := domaintrackpad.Command{Type: domaintrackpad.CommandDown, Button: domaintrackpad.ButtonLeft}
	up := domaintrackpad.Command{Type: domaintrackpad.CommandUp, Button: domaintrackpad.ButtonLeft}
	if _, err := svc.Handle(id, down); err != nil {
		t.Fatalf("down: %v", err)
	}
	if _, err := svc.Handle(id, down); err != nil {
		t.Fatalf("duplicate down: %v", err)
	}
	if _, err := svc.Handle(id, up); err != nil {
		t.Fatalf("up: %v", err)
	}
	if _, err := svc.Handle(id, up); err != nil {
		t.Fatalf("duplicate up: %v", err)
	}

	if len(input.clicks) != 1 || input.clicks[0] != "left" {
		t.Fatalf("clicks = %v, want one left click", input.clicks)
	}
	if len(input.downs) != 1 || len(input.ups) != 1 {
		t.Fatalf("downs=%v ups=%v, want one each", input.downs, input.ups)
	}
}

func TestTypeTextSplitsAndAcknowledgesRuneCount(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	id := joinSession(t, svc, &fakeConn{})
	text := "a\r\n你好😀"

	ack, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandText, Text: text})
	if err != nil {
		t.Fatalf("text: %v", err)
	}
	if ack.TextChars != utf8.RuneCountInString(text) {
		t.Fatalf("ack chars = %d, want %d", ack.TextChars, utf8.RuneCountInString(text))
	}
	if len(input.chunks) != 1 {
		t.Fatalf("chunk batches = %d, want 1", len(input.chunks))
	}
	var rebuilt strings.Builder
	for _, chunk := range input.chunks[0] {
		rebuilt.WriteString(string(utf16.Decode(chunk)))
	}
	if rebuilt.String() != text {
		t.Fatalf("rebuilt = %q, want %q", rebuilt.String(), text)
	}

	ack, err = svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandKey, Key: "enter"})
	if err != nil {
		t.Fatalf("enter: %v", err)
	}
	if ack.Key != "enter" || len(input.keys) != 1 || input.keys[0] != "enter" {
		t.Fatalf("key ack = %+v, keys = %v", ack, input.keys)
	}

	ack, err = svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandKey, Key: "backspace"})
	if err != nil {
		t.Fatalf("backspace: %v", err)
	}
	if ack.Key != "backspace" || len(input.keys) != 2 || input.keys[1] != "backspace" {
		t.Fatalf("key ack = %+v, keys = %v", ack, input.keys)
	}
}

func TestRefreshStoppingReleasesAndClosesCurrentSession(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	conn := &fakeConn{}
	id := joinSession(t, svc, conn)
	if _, err := svc.Handle(id, domaintrackpad.Command{
		Type: domaintrackpad.CommandDown, Button: domaintrackpad.ButtonMiddle,
	}); err != nil {
		t.Fatalf("down: %v", err)
	}

	input.trusted = false
	status, err := svc.Refresh()
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if status.Running {
		t.Fatalf("status = %+v, want stopped", status)
	}
	if got := input.ups; len(got) != 1 || got[0] != "middle" {
		t.Fatalf("released = %v, want [middle]", got)
	}
	if !conn.isClosed() || conn.closeCode() != ClosePermission {
		t.Fatalf("conn closed=%v code=%d, want %d", conn.isClosed(), conn.closeCode(), ClosePermission)
	}
	if _, err := svc.Join(&fakeConn{}, false); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("join after stop = %v, want ErrNotRunning", err)
	}
}

func TestCloseReleasesAndStops(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	conn := &fakeConn{}
	id := joinSession(t, svc, conn)
	if _, err := svc.Handle(id, domaintrackpad.Command{
		Type: domaintrackpad.CommandDown, Button: domaintrackpad.ButtonLeft,
	}); err != nil {
		t.Fatalf("down: %v", err)
	}

	if err := svc.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	if got := input.ups; len(got) != 1 || got[0] != "left" {
		t.Fatalf("released = %v, want [left]", got)
	}
	if !conn.isClosed() || conn.closeCode() != CloseGoingAway {
		t.Fatalf("conn closed=%v code=%d, want %d", conn.isClosed(), conn.closeCode(), CloseGoingAway)
	}
	if svc.Status().Running {
		t.Fatal("service still running after Close")
	}
	if err := svc.Close(); err != nil {
		t.Fatalf("second close: %v", err)
	}
}

func TestInjectionFailureIsReturned(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	id := joinSession(t, svc, &fakeConn{})

	boom := errors.New("boom")
	input.moveErr = boom
	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandMove, DX: 1}); !errors.Is(err, boom) {
		t.Fatalf("move error = %v, want boom", err)
	}

	input.downErr = boom
	if _, err := svc.Handle(id, domaintrackpad.Command{
		Type: domaintrackpad.CommandDown, Button: domaintrackpad.ButtonLeft,
	}); !errors.Is(err, boom) {
		t.Fatalf("down error = %v, want boom", err)
	}
	if svc.pressed[domaintrackpad.ButtonLeft] {
		t.Fatal("failed mouse down was recorded as held")
	}
}

func TestHandleRejectsInvalidCommand(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true}
	svc := startService(t, input)
	id := joinSession(t, svc, &fakeConn{})
	if _, err := svc.Handle(id, domaintrackpad.Command{Type: domaintrackpad.CommandKey, Key: "escape"}); err == nil {
		t.Fatal("invalid key was accepted")
	}
}
