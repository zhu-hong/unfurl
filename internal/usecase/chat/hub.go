package chat

import (
	"errors"
	"sort"
	"sync"

	domainchat "local/unfurl/internal/domain/chat"
)

// Member is one participant of the room. It is re-exported so the HTTP layer
// can build its DTOs without importing the domain package too.
type Member = domainchat.Member

// ValidID and ValidName expose the domain input rules to the HTTP layer.
func ValidID(id string) bool     { return domainchat.ValidID(id) }
func ValidName(name string) bool { return domainchat.ValidName(name) }

// ErrFull reports a join that the room cannot accept.
var ErrFull = errors.New("chat room full")

// Close codes this usecase asks the transport to send. 4000-4999 is the
// application range; 1001 and 1008 are the protocol's own.
const (
	CloseGoingAway  = 1001
	CloseSlowClient = 1008
	CloseRoomFull   = 4001
	CloseReplaced   = 4002
)

// Conn is the write side of one connection. Send must not block: a full
// queue returns an error and the Hub drops the connection.
type Conn interface {
	Send(payload []byte) error
	Close(code int, reason string)
}

type peer struct {
	conn Conn
	name string
}

// Hub is the single room. All methods are safe for concurrent use.
type Hub struct {
	mu    sync.Mutex
	max   int
	peers map[string]*peer
}

// NewHub builds a room that accepts at most maxClients distinct IDs.
func NewHub(maxClients int) *Hub {
	return &Hub{
		max:   maxClients,
		peers: make(map[string]*peer, maxClients),
	}
}

// Join adds conn under id and returns the new member list. When id is already
// connected, the old conn is replaced and reported through replaced; the
// room size does not grow. When the room is full it returns ErrFull.
func (h *Hub) Join(id, name string, conn Conn) (members []Member, replaced bool, err error) {
	h.mu.Lock()
	old, exists := h.peers[id]
	if !exists && len(h.peers) >= h.max {
		h.mu.Unlock()
		return nil, false, ErrFull
	}
	h.peers[id] = &peer{conn: conn, name: name}
	members = h.membersLocked()
	h.mu.Unlock()

	// Closing outside the lock keeps a slow close handshake out of everyone
	// else's join and broadcast path.
	if exists && old.conn != conn {
		replaced = true
		old.conn.Close(CloseReplaced, "replaced")
	}
	return members, replaced, nil
}

// Leave removes conn only when it is still the connection registered under
// id. A replaced connection's late Leave must not evict the new one.
func (h *Hub) Leave(id string, conn Conn) (members []Member, changed bool) {
	h.mu.Lock()
	defer h.mu.Unlock()

	current, ok := h.peers[id]
	if !ok || current.conn != conn {
		return h.membersLocked(), false
	}
	delete(h.peers, id)
	return h.membersLocked(), true
}

// Rename updates the display name of the connection currently registered under
// id. A replaced connection must not rename the room, so the conn is checked.
func (h *Hub) Rename(id string, conn Conn, name string) (members []Member, changed bool) {
	h.mu.Lock()
	defer h.mu.Unlock()

	current, ok := h.peers[id]
	if !ok || current.conn != conn || current.name == name {
		return h.membersLocked(), false
	}
	current.name = name
	return h.membersLocked(), true
}

// Members returns a sorted snapshot of the room.
func (h *Hub) Members() []Member {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.membersLocked()
}

// Broadcast sends payload to every connection. Connections whose queue is
// full are removed and closed with CloseSlowClient; changed reports that.
func (h *Hub) Broadcast(payload []byte) (members []Member, changed bool) {
	var dropped []Conn

	h.mu.Lock()
	for id, p := range h.peers {
		if err := p.conn.Send(payload); err != nil {
			dropped = append(dropped, p.conn)
			delete(h.peers, id)
		}
	}
	members = h.membersLocked()
	h.mu.Unlock()

	for _, conn := range dropped {
		conn.Close(CloseSlowClient, "slow client")
	}
	return members, len(dropped) > 0
}

// Close drops every connection and asks it to report CloseGoingAway. The map
// is emptied first so a second Close does not close anything twice.
func (h *Hub) Close() {
	h.mu.Lock()
	conns := make([]Conn, 0, len(h.peers))
	for _, p := range h.peers {
		conns = append(conns, p.conn)
	}
	h.peers = make(map[string]*peer)
	h.mu.Unlock()

	for _, conn := range conns {
		conn.Close(CloseGoingAway, "going away")
	}
}

func (h *Hub) membersLocked() []Member {
	members := make([]Member, 0, len(h.peers))
	for id, p := range h.peers {
		members = append(members, Member{ID: id, Name: p.name})
	}
	sort.Slice(members, func(i, j int) bool {
		if members[i].Name != members[j].Name {
			return members[i].Name < members[j].Name
		}
		return members[i].ID < members[j].ID
	})
	return members
}
