// Package subscription owns the 暴风资源 subscription workflow: fetch a detail
// page, keep its episodes locally, refresh it, and export an ad-filtered m3u.
// Nothing here touches the network or the disk directly; the ports are
// implemented by the repo and platform layers.
package subscription

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"local/unfurl/internal/domain/bfzy"
)

var (
	// ErrBadURL reports an input that is not an http(s) page address.
	ErrBadURL = errors.New("invalid url")
	// ErrUpstream reports a failed fetch of the detail page.
	ErrUpstream = errors.New("upstream request failed")
	// ErrInvalidPage reports a page without a usable bfzym3u8 playlist.
	ErrInvalidPage = errors.New("invalid page")
	// ErrDuplicate reports a page that is already subscribed.
	ErrDuplicate = errors.New("duplicate subscription")
	// ErrNotFound reports an unknown subscription id.
	ErrNotFound = errors.New("subscription not found")
	// ErrSaveFailed reports a failed write of the exported m3u.
	ErrSaveFailed = errors.New("save file failed")
)

// Subscription is one detail page and the episodes parsed from it.
type Subscription struct {
	ID        string
	Name      string
	URL       string
	Episodes  []bfzy.Episode
	CreatedAt time.Time
	UpdatedAt time.Time
}

// PageSource fetches a detail page and the URL it finally came from.
type PageSource interface {
	Fetch(ctx context.Context, rawURL string) ([]byte, *url.URL, error)
}

// Store persists subscriptions.
type Store interface {
	List() ([]Subscription, error)
	Get(id string) (Subscription, bool, error)
	Put(Subscription) error
	Delete(id string) (bool, error)
}

// FileSaver asks the user where to write an exported playlist. It is only
// used from the Wails window; the browser path downloads the HTTP link.
type FileSaver interface {
	Save(suggestedName string, content []byte) (path string, cancelled bool, err error)
}

// Service implements the subscription workflow.
type Service struct {
	source  PageSource
	store   Store
	saver   FileSaver
	baseURL string
}

// New builds a Service. baseURL is the address this app serves its playlist
// endpoint on.
func New(source PageSource, store Store, saver FileSaver, baseURL string) *Service {
	return &Service{
		source:  source,
		store:   store,
		saver:   saver,
		baseURL: strings.TrimSuffix(baseURL, "/"),
	}
}

// List returns every subscription, newest first as the store orders them.
func (s *Service) List() ([]Subscription, error) {
	return s.store.List()
}

// Add fetches pageURL, parses it, and stores a new subscription named after
// the page title.
func (s *Service) Add(ctx context.Context, pageURL string) (Subscription, error) {
	pageURL = strings.TrimSpace(pageURL)
	if err := validatePageURL(pageURL); err != nil {
		return Subscription{}, err
	}
	if err := s.ensureUnique(pageURL, ""); err != nil {
		return Subscription{}, err
	}
	page, err := s.fetch(ctx, pageURL)
	if err != nil {
		return Subscription{}, err
	}

	name := strings.TrimSpace(page.Title)
	if name == "" {
		name = "暴风资源订阅"
	}
	id, err := newID()
	if err != nil {
		return Subscription{}, err
	}
	now := time.Now()
	sub := Subscription{
		ID:        id,
		Name:      name,
		URL:       pageURL,
		Episodes:  page.Episodes,
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := s.store.Put(sub); err != nil {
		return Subscription{}, err
	}
	return sub, nil
}

// Update renames a subscription and, when pageURL changes, re-fetches it. A
// failure changes nothing.
func (s *Service) Update(ctx context.Context, id, name, pageURL string) (Subscription, error) {
	sub, ok, err := s.store.Get(id)
	if err != nil {
		return Subscription{}, err
	}
	if !ok {
		return Subscription{}, ErrNotFound
	}

	name = strings.TrimSpace(name)
	pageURL = strings.TrimSpace(pageURL)
	changed := false

	if pageURL != "" && pageURL != sub.URL {
		if err := validatePageURL(pageURL); err != nil {
			return Subscription{}, err
		}
		if err := s.ensureUnique(pageURL, id); err != nil {
			return Subscription{}, err
		}
		page, err := s.fetch(ctx, pageURL)
		if err != nil {
			return Subscription{}, err
		}
		sub.URL = pageURL
		sub.Episodes = page.Episodes
		sub.UpdatedAt = time.Now()
		changed = true
	}
	if name != "" && name != sub.Name {
		sub.Name = name
		changed = true
	}
	if !changed {
		return sub, nil
	}
	if err := s.store.Put(sub); err != nil {
		return Subscription{}, err
	}
	return sub, nil
}

// Refresh re-parses the stored page, replaces the episode list and syncs the
// name from the page title. A failure keeps the old record.
func (s *Service) Refresh(ctx context.Context, id string) (Subscription, error) {
	sub, ok, err := s.store.Get(id)
	if err != nil {
		return Subscription{}, err
	}
	if !ok {
		return Subscription{}, ErrNotFound
	}
	page, err := s.fetch(ctx, sub.URL)
	if err != nil {
		return Subscription{}, err
	}
	if name := strings.TrimSpace(page.Title); name != "" {
		sub.Name = name
	}
	sub.Episodes = page.Episodes
	sub.UpdatedAt = time.Now()
	if err := s.store.Put(sub); err != nil {
		return Subscription{}, err
	}
	return sub, nil
}

// Delete removes a subscription from local storage.
func (s *Service) Delete(id string) error {
	deleted, err := s.store.Delete(id)
	if err != nil {
		return err
	}
	if !deleted {
		return ErrNotFound
	}
	return nil
}

// Export renders the cached episodes as an m3u. It never fetches anything.
func (s *Service) Export(id string) ([]byte, string, error) {
	sub, ok, err := s.store.Get(id)
	if err != nil {
		return nil, "", err
	}
	if !ok {
		return nil, "", ErrNotFound
	}
	return []byte(s.renderM3U(sub)), sanitizeFileName(sub.Name) + ".m3u", nil
}

// Download exports the playlist and asks the native save dialog for a path.
// Only the Wails frontend calls this; a browser uses the HTTP playlist link.
func (s *Service) Download(id string) (string, bool, error) {
	content, filename, err := s.Export(id)
	if err != nil {
		return "", false, err
	}
	path, cancelled, err := s.saver.Save(filename, content)
	if err != nil {
		return "", false, fmt.Errorf("%w: %v", ErrSaveFailed, err)
	}
	return path, cancelled, nil
}

// fetch gets the page and parses it, mapping each failure to its sentinel.
func (s *Service) fetch(ctx context.Context, pageURL string) (bfzy.Page, error) {
	body, final, err := s.source.Fetch(ctx, pageURL)
	if err != nil {
		return bfzy.Page{}, fmt.Errorf("%w: %v", ErrUpstream, err)
	}
	page, err := bfzy.Parse(body, final)
	if err != nil {
		return bfzy.Page{}, fmt.Errorf("%w: %v", ErrInvalidPage, err)
	}
	return page, nil
}

// ensureUnique rejects a page URL another subscription already uses.
func (s *Service) ensureUnique(pageURL, exceptID string) error {
	subs, err := s.store.List()
	if err != nil {
		return err
	}
	for _, sub := range subs {
		if sub.ID != exceptID && sub.URL == pageURL {
			return ErrDuplicate
		}
	}
	return nil
}

func (s *Service) renderM3U(sub Subscription) string {
	var builder strings.Builder
	builder.WriteString("#EXTM3U\n")
	for _, episode := range sub.Episodes {
		name := strings.NewReplacer("\r", " ", "\n", " ").Replace(episode.Name)
		builder.WriteString("#EXTINF:-1,")
		builder.WriteString(name)
		builder.WriteString("\n")
		builder.WriteString(s.playURL(episode.URL))
		builder.WriteString("\n")
	}
	return builder.String()
}

func (s *Service) playURL(episodeURL string) string {
	return s.baseURL + "/api/bf/adblock/playlist?url=" + url.QueryEscape(episodeURL)
}

func validatePageURL(rawURL string) error {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Host == "" {
		return ErrBadURL
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return ErrBadURL
	}
	return nil
}

func newID() (string, error) {
	var buf [8]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("generate id: %w", err)
	}
	return "sub_" + hex.EncodeToString(buf[:]), nil
}

// sanitizeFileName makes a subscription name safe for both macOS and Windows.
func sanitizeFileName(name string) string {
	var builder strings.Builder
	for _, r := range name {
		if r < 0x20 || strings.ContainsRune(`\/:*?"<>|`, r) {
			builder.WriteRune('_')
			continue
		}
		builder.WriteRune(r)
	}
	cleaned := strings.Trim(builder.String(), " .")
	if cleaned == "" {
		cleaned = "暴风资源订阅"
	}
	runes := []rune(cleaned)
	if len(runes) > 100 {
		cleaned = string(runes[:100])
	}
	return cleaned
}
