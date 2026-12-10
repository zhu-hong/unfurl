package chat

import (
	"errors"
	"sync"
	"testing"
)

// fakeConn records what the Hub sends and how it closes, so the Hub can be
// tested without a network connection.
type fakeConn struct {
	mu     sync.Mutex
	sent   [][]byte
	code   int
	full   bool
	closed bool
}

func (f *fakeConn) Send(p []byte) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.full {
		return errors.New("queue full")
	}
	f.sent = append(f.sent, p)
	return nil
}

func (f *fakeConn) Close(code int, _ string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.code = code
	f.closed = true
}

func TestJoinReturnsMembers(t *testing.T) {
	h := NewHub(20)

	members, replaced, err := h.Join("client-b", "乙", &fakeConn{})
	if err != nil {
		t.Fatalf("first join: %v", err)
	}
	if replaced {
		t.Fatal("first join reported a replacement")
	}
	if len(members) != 1 || members[0].Name != "乙" {
		t.Fatalf("members after first join = %+v", members)
	}

	members, replaced, err = h.Join("client-a", "甲", &fakeConn{})
	if err != nil {
		t.Fatalf("second join: %v", err)
	}
	if replaced {
		t.Fatal("distinct id reported a replacement")
	}
	if len(members) != 2 {
		t.Fatalf("members = %+v, want 2", members)
	}
	if members[0].Name != "乙" || members[1].Name != "甲" {
		t.Fatalf("members not sorted by name: %+v", members)
	}
}

func TestJoinSameIDReplacesOld(t *testing.T) {
	h := NewHub(20)
	old := &fakeConn{}

	if _, _, err := h.Join("client-a", "旧名", old); err != nil {
		t.Fatalf("first join: %v", err)
	}
	members, replaced, err := h.Join("client-a", "新名", &fakeConn{})
	if err != nil {
		t.Fatalf("rejoin: %v", err)
	}
	if !replaced {
		t.Fatal("same id did not report a replacement")
	}
	if old.code != CloseReplaced {
		t.Fatalf("old conn close code = %d, want %d", old.code, CloseReplaced)
	}
	if len(members) != 1 || members[0].Name != "新名" {
		t.Fatalf("members = %+v, want the new name only", members)
	}
	if got := h.Members(); len(got) != 1 || got[0].Name != "新名" {
		t.Fatalf("Members() = %+v, want the new name only", got)
	}
}

func TestJoinRejectsWhenFull(t *testing.T) {
	h := NewHub(1)
	if _, _, err := h.Join("client-a", "甲", &fakeConn{}); err != nil {
		t.Fatalf("first join: %v", err)
	}
	if _, _, err := h.Join("client-b", "乙", &fakeConn{}); !errors.Is(err, ErrFull) {
		t.Fatalf("second join error = %v, want ErrFull", err)
	}
	if got := h.Members(); len(got) != 1 {
		t.Fatalf("members = %+v, want 1", got)
	}
}

func TestLeaveIgnoresReplacedConn(t *testing.T) {
	h := NewHub(20)
	old := &fakeConn{}
	current := &fakeConn{}
	if _, _, err := h.Join("client-a", "旧名", old); err != nil {
		t.Fatalf("first join: %v", err)
	}
	if _, _, err := h.Join("client-a", "新名", current); err != nil {
		t.Fatalf("rejoin: %v", err)
	}

	members, changed := h.Leave("client-a", old)
	if changed {
		t.Fatal("leaving with the replaced conn removed the current one")
	}
	if len(members) != 1 || members[0].Name != "新名" {
		t.Fatalf("members = %+v, want the current connection", members)
	}
}

func TestBroadcastDropsSlowClient(t *testing.T) {
	h := NewHub(20)
	fast := &fakeConn{}
	slow := &fakeConn{full: true}
	if _, _, err := h.Join("client-a", "甲", fast); err != nil {
		t.Fatalf("join fast: %v", err)
	}
	if _, _, err := h.Join("client-b", "乙", slow); err != nil {
		t.Fatalf("join slow: %v", err)
	}

	members, changed := h.Broadcast([]byte("hello"))
	if !changed {
		t.Fatal("Broadcast did not report dropping the slow client")
	}
	if slow.code != CloseSlowClient {
		t.Fatalf("slow conn close code = %d, want %d", slow.code, CloseSlowClient)
	}
	if len(members) != 1 || members[0].ID != "client-a" {
		t.Fatalf("members = %+v, want only the fast client", members)
	}
	if len(fast.sent) != 1 || string(fast.sent[0]) != "hello" {
		t.Fatalf("fast client sent = %q", fast.sent)
	}
}

func TestCloseClosesAll(t *testing.T) {
	h := NewHub(20)
	a := &fakeConn{}
	b := &fakeConn{}
	if _, _, err := h.Join("client-a", "甲", a); err != nil {
		t.Fatalf("join a: %v", err)
	}
	if _, _, err := h.Join("client-b", "乙", b); err != nil {
		t.Fatalf("join b: %v", err)
	}

	h.Close()

	for name, conn := range map[string]*fakeConn{"a": a, "b": b} {
		if !conn.closed {
			t.Fatalf("conn %s not closed", name)
		}
		if conn.code != CloseGoingAway {
			t.Fatalf("conn %s close code = %d, want %d", name, conn.code, CloseGoingAway)
		}
	}
	if got := h.Members(); len(got) != 0 {
		t.Fatalf("members after Close = %+v, want empty", got)
	}
}

func TestLeaveRemovesCurrentConn(t *testing.T) {
	h := NewHub(20)
	conn := &fakeConn{}
	if _, _, err := h.Join("client-a", "甲", conn); err != nil {
		t.Fatalf("join: %v", err)
	}

	members, changed := h.Leave("client-a", conn)
	if !changed {
		t.Fatal("leaving with the current conn did not remove it")
	}
	if len(members) != 0 {
		t.Fatalf("members = %+v, want empty", members)
	}
}

func TestRenameUpdatesName(t *testing.T) {
	h := NewHub(20)
	conn := &fakeConn{}
	if _, _, err := h.Join("client-a", "旧名", conn); err != nil {
		t.Fatalf("join: %v", err)
	}

	members, changed := h.Rename("client-a", conn, "新名")
	if !changed {
		t.Fatal("rename reported no change")
	}
	if len(members) != 1 || members[0].Name != "新名" {
		t.Fatalf("members = %+v, want the new name", members)
	}
	if got := h.Members(); len(got) != 1 || got[0].Name != "新名" {
		t.Fatalf("Members() = %+v, want the new name", got)
	}
}

func TestRenameIgnoresReplacedConn(t *testing.T) {
	h := NewHub(20)
	old := &fakeConn{}
	if _, _, err := h.Join("client-a", "旧名", old); err != nil {
		t.Fatalf("join: %v", err)
	}
	if _, _, err := h.Join("client-a", "新名", &fakeConn{}); err != nil {
		t.Fatalf("rejoin: %v", err)
	}
	if _, changed := h.Rename("client-a", old, "旧连接改名"); changed {
		t.Fatal("replaced connection renamed the room")
	}
	if got := h.Members(); got[0].Name != "新名" {
		t.Fatalf("Members() = %+v, want the new connection's name", got)
	}
}
