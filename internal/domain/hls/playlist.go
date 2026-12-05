// Package hls parses HLS playlists and removes the ad segments stitched into
// them. It performs no IO: callers hand in the playlist text and the URL it was
// fetched from, and get back a model whose segment URIs are absolute.
package hls

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// ErrNotPlaylist reports text that is not a usable m3u8 playlist: an empty
// body, an HTML error page, or a playlist without segments or variants.
var ErrNotPlaylist = errors.New("not an m3u8 playlist")

// Segment is one media segment of a playlist. URI is always absolute.
type Segment struct {
	URI      string
	Duration float64
}

// Item is one line of a media playlist in file order: either a tag (Tag is
// set) or a segment (Segment is set).
type Item struct {
	Tag     string
	Segment *Segment
}

// Media is a parsed media playlist.
type Media struct {
	Items   []Item
	EndList bool
	Base    *url.URL
}

// Variant is one rendition listed by a master playlist.
type Variant struct {
	URI       string
	Bandwidth int
}

var (
	uriAttribute = regexp.MustCompile(`URI="([^"]*)"`)
)

// IsMaster reports whether text is a master playlist, which lists renditions
// instead of segments.
func IsMaster(text string) bool {
	return strings.Contains(text, "#EXT-X-STREAM-INF")
}

// ParseMaster returns the renditions of a master playlist with absolute URIs.
func ParseMaster(text string, base *url.URL) ([]Variant, error) {
	lines := splitLines(text)
	if !hasHeader(lines) {
		return nil, ErrNotPlaylist
	}

	var variants []Variant
	bandwidth := 0
	expectURI := false
	for _, line := range lines {
		switch {
		case strings.HasPrefix(line, "#EXT-X-STREAM-INF"):
			bandwidth = parseBandwidth(line)
			expectURI = true
		case strings.HasPrefix(line, "#"):
			// Other tags do not describe a rendition.
		case expectURI:
			variants = append(variants, Variant{URI: resolve(base, line), Bandwidth: bandwidth})
			expectURI = false
		}
	}
	if len(variants) == 0 {
		return nil, ErrNotPlaylist
	}
	return variants, nil
}

// BestVariant picks the highest-bandwidth rendition. A list without BANDWIDTH
// attributes yields its first rendition rather than an empty one.
func BestVariant(vs []Variant) Variant {
	if len(vs) == 0 {
		return Variant{}
	}
	best := vs[0]
	for _, v := range vs[1:] {
		if v.Bandwidth > best.Bandwidth {
			best = v
		}
	}
	return best
}

// HasExternalRenditions reports a master playlist that points at separate audio
// or subtitle renditions. Their segments live in another playlist, so every
// variant here would play without that stream.
func HasExternalRenditions(text string) bool {
	for _, line := range splitLines(text) {
		if strings.HasPrefix(line, "#EXT-X-MEDIA:") && strings.Contains(line, `URI="`) {
			return true
		}
	}
	return false
}

// parseBandwidth reads BANDWIDTH from a STREAM-INF attribute list. A substring
// match would pick up AVERAGE-BANDWIDTH, which is a different attribute.
func parseBandwidth(line string) int {
	attributes := strings.TrimPrefix(line, "#EXT-X-STREAM-INF:")
	for _, attribute := range strings.Split(attributes, ",") {
		key, value, ok := strings.Cut(strings.TrimSpace(attribute), "=")
		if !ok || key != "BANDWIDTH" {
			continue
		}
		if bandwidth, err := strconv.Atoi(strings.Trim(strings.TrimSpace(value), `"`)); err == nil {
			return bandwidth
		}
	}
	return 0
}

// ParseMedia parses a media playlist. Segment and key URIs are resolved against
// base so the result can be served from any other location.
func ParseMedia(text string, base *url.URL) (*Media, error) {
	lines := splitLines(text)
	if !hasHeader(lines) {
		return nil, ErrNotPlaylist
	}

	m := &Media{Base: base}
	var pending *Segment
	for _, line := range lines {
		switch {
		case line == "#EXT-X-ENDLIST":
			m.EndList = true
		case strings.HasPrefix(line, "#EXTINF:"):
			pending = &Segment{Duration: parseDuration(line)}
		case strings.HasPrefix(line, "#"):
			m.Items = append(m.Items, Item{Tag: absolutizeTag(base, line)})
		default:
			// A URI line belongs to the preceding EXTINF; without one it is
			// not a segment and gets dropped.
			if pending == nil {
				continue
			}
			pending.URI = resolve(base, line)
			m.Items = append(m.Items, Item{Segment: pending})
			pending = nil
		}
	}

	if countSegments(m.Items) == 0 {
		return nil, ErrNotPlaylist
	}
	return m, nil
}

// String renders the playlist back to m3u8 text.
func (m *Media) String() string {
	lines := make([]string, 0, len(m.Items)+1)
	for _, it := range m.Items {
		if it.Segment != nil {
			lines = append(lines, fmt.Sprintf("#EXTINF:%s,", formatDuration(it.Segment.Duration)))
			lines = append(lines, it.Segment.URI)
			continue
		}
		lines = append(lines, it.Tag)
	}
	if m.EndList {
		lines = append(lines, "#EXT-X-ENDLIST")
	}
	return strings.Join(lines, "\n") + "\n"
}

func countSegments(items []Item) int {
	n := 0
	for _, it := range items {
		if it.Segment != nil {
			n++
		}
	}
	return n
}

// splitLines drops blank lines, the CR of CRLF, and surrounding whitespace.
func splitLines(text string) []string {
	raw := strings.Split(text, "\n")
	lines := make([]string, 0, len(raw))
	for _, line := range raw {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		lines = append(lines, line)
	}
	return lines
}

func hasHeader(lines []string) bool {
	return len(lines) > 0 && lines[0] == "#EXTM3U"
}

// absolutizeTag resolves the URI attribute of key and map tags, which would
// otherwise point at the playlist's new host once it is served locally.
func absolutizeTag(base *url.URL, tag string) string {
	if !strings.HasPrefix(tag, "#EXT-X-KEY:") && !strings.HasPrefix(tag, "#EXT-X-MAP:") && !strings.HasPrefix(tag, "#EXT-X-SESSION-KEY:") {
		return tag
	}
	return uriAttribute.ReplaceAllStringFunc(tag, func(match string) string {
		value := strings.TrimSuffix(strings.TrimPrefix(match, `URI="`), `"`)
		return `URI="` + resolve(base, value) + `"`
	})
}

func resolve(base *url.URL, ref string) string {
	if base == nil {
		return ref
	}
	parsed, err := url.Parse(ref)
	if err != nil {
		return ref
	}
	return base.ResolveReference(parsed).String()
}

func parseDuration(line string) float64 {
	rest := strings.TrimPrefix(line, "#EXTINF:")
	if comma := strings.IndexByte(rest, ','); comma >= 0 {
		rest = rest[:comma]
	}
	d, err := strconv.ParseFloat(strings.TrimSpace(rest), 64)
	if err != nil {
		return 0
	}
	return d
}

func formatDuration(d float64) string {
	return strconv.FormatFloat(d, 'f', -1, 64)
}
