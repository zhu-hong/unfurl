// Package subscriptions persists 暴风资源 subscriptions in one JSON file. It is
// the only place that knows the file format; the usecase sees subscriptions.
package subscriptions

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"

	"local/unfurl/internal/domain/bfzy"
	"local/unfurl/internal/usecase/subscription"
)

const fileVersion = 2

// Store loads and writes subscriptions.json. A failed load is sticky: every
// method returns that error and the file is never overwritten.
type Store struct {
	mu   sync.Mutex
	path string
	subs []subscription.Subscription
	err  error
}

var _ subscription.Store = (*Store)(nil)

// NewStore loads path, creating its directory when needed. A missing file is
// an empty list; a malformed file puts the store in a failed state.
func NewStore(path string) *Store {
	store := &Store{path: path}
	store.load()
	return store
}

// List returns copies of every subscription in display order.
func (s *Store) List() ([]subscription.Subscription, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return nil, s.err
	}
	out := make([]subscription.Subscription, len(s.subs))
	for i, sub := range s.subs {
		out[i] = clone(sub)
	}
	return out, nil
}

// Get returns one subscription and whether it exists.
func (s *Store) Get(id string) (subscription.Subscription, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return subscription.Subscription{}, false, s.err
	}
	for _, sub := range s.subs {
		if sub.ID == id {
			return clone(sub), true, nil
		}
	}
	return subscription.Subscription{}, false, nil
}

// Put inserts or replaces a subscription. The in-memory list changes only
// after the file was written.
func (s *Store) Put(sub subscription.Subscription) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}

	next := make([]subscription.Subscription, len(s.subs))
	copy(next, s.subs)
	replaced := false
	for i := range next {
		if next[i].ID == sub.ID {
			next[i] = clone(sub)
			replaced = true
			break
		}
	}
	if !replaced {
		next = append([]subscription.Subscription{clone(sub)}, next...)
	}
	if err := s.write(next); err != nil {
		return err
	}
	s.subs = next
	return nil
}

// Reorder replaces the display order with ids. The list must name every
// stored subscription exactly once; anything else leaves the store untouched.
func (s *Store) Reorder(ids []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	if len(ids) != len(s.subs) {
		return subscription.ErrBadOrder
	}

	byID := make(map[string]subscription.Subscription, len(s.subs))
	for _, sub := range s.subs {
		byID[sub.ID] = sub
	}
	next := make([]subscription.Subscription, 0, len(ids))
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		sub, ok := byID[id]
		if !ok || seen[id] {
			return subscription.ErrBadOrder
		}
		seen[id] = true
		next = append(next, sub)
	}
	if err := s.write(next); err != nil {
		return err
	}
	s.subs = next
	return nil
}

// Delete removes a subscription and reports whether it existed.
func (s *Store) Delete(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return false, s.err
	}

	next := make([]subscription.Subscription, 0, len(s.subs))
	found := false
	for _, sub := range s.subs {
		if sub.ID == id {
			found = true
			continue
		}
		next = append(next, sub)
	}
	if !found {
		return false, nil
	}
	if err := s.write(next); err != nil {
		return false, err
	}
	s.subs = next
	return true, nil
}

func (s *Store) load() {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		s.err = fmt.Errorf("create subscription directory: %w", err)
		return
	}
	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return
	}
	if err != nil {
		s.err = fmt.Errorf("read subscriptions: %w", err)
		return
	}

	var stored file
	if err := json.Unmarshal(data, &stored); err != nil {
		s.err = fmt.Errorf("decode subscriptions: %w", err)
		return
	}
	if stored.Version != 0 && stored.Version != 1 && stored.Version != fileVersion {
		s.err = fmt.Errorf("unsupported subscriptions version %d", stored.Version)
		return
	}
	s.subs = make([]subscription.Subscription, 0, len(stored.Subscriptions))
	for _, record := range stored.Subscriptions {
		s.subs = append(s.subs, record.subscription())
	}
	if stored.Version < fileVersion {
		// version 1 及更早的文件只记新增顺序，显示顺序是读取时按创建时间倒序算的。
		sort.SliceStable(s.subs, func(i, j int) bool {
			return s.subs[i].CreatedAt.After(s.subs[j].CreatedAt)
		})
	}
}

// write marshals next and replaces the file atomically.
func (s *Store) write(next []subscription.Subscription) error {
	stored := file{
		Version:       fileVersion,
		Subscriptions: make([]record, 0, len(next)),
	}
	for _, sub := range next {
		stored.Subscriptions = append(stored.Subscriptions, recordOf(sub))
	}
	data, err := json.MarshalIndent(stored, "", "  ")
	if err != nil {
		return fmt.Errorf("encode subscriptions: %w", err)
	}

	temp := s.path + ".tmp"
	if err := os.WriteFile(temp, data, 0o600); err != nil {
		return fmt.Errorf("write subscriptions: %w", err)
	}
	if err := os.Rename(temp, s.path); err != nil {
		return fmt.Errorf("replace subscriptions: %w", err)
	}
	return nil
}

func clone(sub subscription.Subscription) subscription.Subscription {
	copied := sub
	copied.Episodes = append([]bfzy.Episode(nil), sub.Episodes...)
	return copied
}

type file struct {
	Version       int      `json:"version"`
	Subscriptions []record `json:"subscriptions"`
}

type record struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	URL       string          `json:"url"`
	Episodes  []episodeRecord `json:"episodes"`
	CreatedAt time.Time       `json:"createdAt"`
	UpdatedAt time.Time       `json:"updatedAt"`
}

type episodeRecord struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

func recordOf(sub subscription.Subscription) record {
	episodes := make([]episodeRecord, 0, len(sub.Episodes))
	for _, episode := range sub.Episodes {
		episodes = append(episodes, episodeRecord{Name: episode.Name, URL: episode.URL})
	}
	return record{
		ID:        sub.ID,
		Name:      sub.Name,
		URL:       sub.URL,
		Episodes:  episodes,
		CreatedAt: sub.CreatedAt,
		UpdatedAt: sub.UpdatedAt,
	}
}

func (r record) subscription() subscription.Subscription {
	episodes := make([]bfzy.Episode, 0, len(r.Episodes))
	for _, episode := range r.Episodes {
		episodes = append(episodes, bfzy.Episode{Name: episode.Name, URL: episode.URL})
	}
	return subscription.Subscription{
		ID:        r.ID,
		Name:      r.Name,
		URL:       r.URL,
		Episodes:  episodes,
		CreatedAt: r.CreatedAt,
		UpdatedAt: r.UpdatedAt,
	}
}
