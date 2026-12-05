// Package hlsfilter turns a source HLS playlist into an ad-free one and keeps
// the result available for a player. It owns the workflow; fetching, storage
// and launching the player are interfaces implemented by outer layers.
package hlsfilter

import (
	"context"
	"crypto/rand"
	"encoding/base32"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"local/unfurl/internal/domain/hls"
)

var (
	// ErrBadURL reports an input that is not an http(s) URL.
	ErrBadURL = errors.New("invalid url")
	// ErrUpstream reports a failed fetch of the source playlist.
	ErrUpstream = errors.New("upstream request failed")
	// ErrInvalidPlaylist reports content that is not a usable m3u8 playlist.
	ErrInvalidPlaylist = errors.New("invalid playlist")
	// ErrNotFound reports an unknown or expired session.
	ErrNotFound = errors.New("session not found")
	// ErrUnsupported reports playlists this tool refuses to rewrite, such as
	// live streams.
	ErrUnsupported = errors.New("unsupported playlist")
	// ErrPlayerUnavailable reports that no external player can be launched.
	ErrPlayerUnavailable = errors.New("player unavailable")
)

// adKeywords are matched case-insensitively against segment URIs.
var adKeywords = []string{"adjump"}

// PlaylistSource fetches a playlist body and the URL it finally came from.
type PlaylistSource interface {
	Fetch(ctx context.Context, rawURL string) ([]byte, *url.URL, error)
}

// SessionStore keeps filtered playlists until they expire.
type SessionStore interface {
	Save(Session)
	Get(id string) (Session, bool)
}

// Launcher opens a URL in an external player.
type Launcher interface {
	Open(rawURL string) error
}

// Session is one filtered playlist, addressed by an opaque id.
type Session struct {
	ID        string
	SourceURL string
	Playlist  []byte
	CreatedAt time.Time
}

// Result is what the caller needs to start playback and to show statistics.
type Result struct {
	ID      string
	PlayURL string
	Stats   hls.Report
}

// Service implements the filter usecase.
type Service struct {
	source   PlaylistSource
	sessions SessionStore
	launcher Launcher
	baseURL  string
	now      func() time.Time
}

// New builds a Service. baseURL is the address the caller serves playlists on.
func New(source PlaylistSource, sessions SessionStore, launcher Launcher, baseURL string, now func() time.Time) *Service {
	return &Service{
		source:   source,
		sessions: sessions,
		launcher: launcher,
		baseURL:  strings.TrimSuffix(baseURL, "/"),
		now:      now,
	}
}

// Create fetches the playlist behind rawURL, drops its ad segments and stores
// the result under a fresh session id.
func (s *Service) Create(ctx context.Context, rawURL string) (Result, error) {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return Result{}, ErrBadURL
	}

	body, final, err := s.source.Fetch(ctx, parsed.String())
	if err != nil {
		return Result{}, fmt.Errorf("%w: %v", ErrUpstream, err)
	}

	if hls.IsMaster(string(body)) {
		// A master that lists audio or subtitle renditions keeps their segments
		// in another playlist; filtering one variant would play without them.
		if hls.HasExternalRenditions(string(body)) {
			return Result{}, fmt.Errorf("%w: the playlist uses separate audio or subtitle renditions", ErrUnsupported)
		}
		variants, err := hls.ParseMaster(string(body), final)
		if err != nil {
			return Result{}, fmt.Errorf("%w: %v", ErrInvalidPlaylist, err)
		}
		body, final, err = s.source.Fetch(ctx, hls.BestVariant(variants).URI)
		if err != nil {
			return Result{}, fmt.Errorf("%w: %v", ErrUpstream, err)
		}
	}

	media, err := hls.ParseMedia(string(body), final)
	if err != nil {
		return Result{}, fmt.Errorf("%w: %v", ErrInvalidPlaylist, err)
	}
	if !media.EndList {
		return Result{}, ErrUnsupported
	}

	filtered, report := hls.Filter(media, hls.FilterOptions{Keywords: adKeywords})

	id, err := newSessionID()
	if err != nil {
		return Result{}, err
	}
	s.sessions.Save(Session{
		ID:        id,
		SourceURL: parsed.String(),
		Playlist:  []byte(filtered.String()),
		CreatedAt: s.now(),
	})

	return Result{
		ID:      id,
		PlayURL: s.baseURL + "/hls/" + id + "/index.m3u8",
		Stats:   report,
	}, nil
}

// Playlist returns the filtered playlist of a session.
func (s *Service) Playlist(id string) ([]byte, error) {
	session, ok := s.sessions.Get(id)
	if !ok {
		return nil, ErrNotFound
	}
	return session.Playlist, nil
}

// Open hands an http(s) URL to the external player.
func (s *Service) Open(rawURL string) error {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return ErrBadURL
	}
	return s.launcher.Open(parsed.String())
}

func newSessionID() (string, error) {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate session id: %w", err)
	}
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(buf), nil
}
