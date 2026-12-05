// Package memsession keeps hlsfilter sessions in memory until they expire.
package memsession

import (
	"sync"
	"time"

	"local/unfurl/internal/usecase/hlsfilter"
)

// Store is a concurrency-safe session map with a fixed time to live.
type Store struct {
	mu       sync.Mutex
	ttl      time.Duration
	now      func() time.Time
	sessions map[string]hlsfilter.Session
}

// New builds a store whose entries expire ttl after they are saved.
func New(ttl time.Duration, now func() time.Time) *Store {
	return &Store{
		ttl:      ttl,
		now:      now,
		sessions: make(map[string]hlsfilter.Session),
	}
}

// Save stores a session and sweeps expired ones on the way in, so the map does
// not need a background janitor.
func (s *Store) Save(session hlsfilter.Session) {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	for id, existing := range s.sessions {
		if now.Sub(existing.CreatedAt) >= s.ttl {
			delete(s.sessions, id)
		}
	}
	s.sessions[session.ID] = session
}

// Get returns a live session, treating expired entries as absent.
func (s *Store) Get(id string) (hlsfilter.Session, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	session, ok := s.sessions[id]
	if !ok {
		return hlsfilter.Session{}, false
	}
	if s.now().Sub(session.CreatedAt) >= s.ttl {
		delete(s.sessions, id)
		return hlsfilter.Session{}, false
	}
	return session, true
}
