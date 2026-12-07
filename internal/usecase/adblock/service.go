// Package adblock turns a source HLS playlist into an ad-free one. It owns the
// workflow; fetching a playlist and launching a player are interfaces
// implemented by outer layers. Nothing is stored: the filtered playlist is
// rebuilt from the source on every request.
package adblock

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"local/unfurl/internal/domain/hls"
)

var (
	// ErrBadURL reports an input that is not an http(s) URL.
	ErrBadURL = errors.New("invalid url")
	// ErrUpstream reports a failed fetch of the source playlist.
	ErrUpstream = errors.New("upstream request failed")
	// ErrInvalidPlaylist reports content that is not a usable m3u8 playlist.
	ErrInvalidPlaylist = errors.New("invalid playlist")
	// ErrUnsupported reports playlists this tool refuses to rewrite, such as
	// live streams or masters with separate audio renditions.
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

// Launcher opens a URL in an external player.
type Launcher interface {
	Open(rawURL string) error
}

// Result is what the caller needs to start playback and to show statistics.
type Result struct {
	PlayURL string
	Stats   hls.Report
}

// Service implements the filter usecase.
type Service struct {
	source   PlaylistSource
	launcher Launcher
}

// New builds a Service.
func New(source PlaylistSource, launcher Launcher) *Service {
	return &Service{
		source:   source,
		launcher: launcher,
	}
}

// PlayURL returns the address a player opens for the given source playlist.
// baseURL is how the current caller reaches this API: the Wails window passes
// its loopback address, a LAN client passes the address it used, so the URL
// works from where it was requested.
func (s *Service) PlayURL(rawURL, baseURL string) string {
	return strings.TrimSuffix(baseURL, "/") + "/api/bf/adblock/playlist?url=" + url.QueryEscape(rawURL)
}

// Analyse filters the playlist behind rawURL and reports what it removed,
// together with the address a player should open.
func (s *Service) Analyse(ctx context.Context, rawURL, baseURL string) (Result, error) {
	parsed, err := parseSourceURL(rawURL)
	if err != nil {
		return Result{}, err
	}
	_, report, err := s.filter(ctx, parsed)
	if err != nil {
		return Result{}, err
	}
	return Result{PlayURL: s.PlayURL(parsed, baseURL), Stats: report}, nil
}

// Playlist returns the filtered playlist of rawURL.
func (s *Service) Playlist(ctx context.Context, rawURL string) ([]byte, error) {
	parsed, err := parseSourceURL(rawURL)
	if err != nil {
		return nil, err
	}
	body, _, err := s.filter(ctx, parsed)
	return body, err
}

// Open hands an http(s) URL to the external player.
func (s *Service) Open(rawURL string) error {
	parsed, err := parseSourceURL(rawURL)
	if err != nil {
		return err
	}
	return s.launcher.Open(parsed)
}

// filter fetches, unfolds a master playlist, parses, drops ad segments and
// renders the result back to m3u8 text.
func (s *Service) filter(ctx context.Context, rawURL string) ([]byte, hls.Report, error) {
	body, final, err := s.source.Fetch(ctx, rawURL)
	if err != nil {
		return nil, hls.Report{}, fmt.Errorf("%w: %v", ErrUpstream, err)
	}

	if hls.IsMaster(string(body)) {
		// A master that lists audio or subtitle renditions keeps their segments
		// in another playlist; filtering one variant would play without them.
		if hls.HasExternalRenditions(string(body)) {
			return nil, hls.Report{}, fmt.Errorf("%w: the playlist uses separate audio or subtitle renditions", ErrUnsupported)
		}
		variants, err := hls.ParseMaster(string(body), final)
		if err != nil {
			return nil, hls.Report{}, fmt.Errorf("%w: %v", ErrInvalidPlaylist, err)
		}
		body, final, err = s.source.Fetch(ctx, hls.BestVariant(variants).URI)
		if err != nil {
			return nil, hls.Report{}, fmt.Errorf("%w: %v", ErrUpstream, err)
		}
	}

	media, err := hls.ParseMedia(string(body), final)
	if err != nil {
		return nil, hls.Report{}, fmt.Errorf("%w: %v", ErrInvalidPlaylist, err)
	}
	if !media.EndList {
		return nil, hls.Report{}, ErrUnsupported
	}

	filtered, report := hls.Filter(media, hls.FilterOptions{Keywords: adKeywords})
	return []byte(filtered.String()), report, nil
}

// parseSourceURL accepts only absolute http(s) URLs and returns their canonical
// form, so the advertised play URL matches what is fetched.
func parseSourceURL(rawURL string) (string, error) {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", ErrBadURL
	}
	return parsed.String(), nil
}
