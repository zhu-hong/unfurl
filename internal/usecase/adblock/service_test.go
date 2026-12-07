package adblock_test

import (
	"bytes"
	"context"
	"errors"
	"net/url"
	"strings"
	"testing"

	"local/unfurl/internal/usecase/adblock"
)

type fakeSource struct {
	body  []byte
	final *url.URL
	err   error
	calls int
}

func (f *fakeSource) Fetch(context.Context, string) ([]byte, *url.URL, error) {
	f.calls++
	return f.body, f.final, f.err
}

type fakeLauncher struct{ opened []string }

func (f *fakeLauncher) Open(rawURL string) error {
	f.opened = append(f.opened, rawURL)
	return nil
}

func mustURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	parsed, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("url.Parse(%q): %v", raw, err)
	}
	return parsed
}

const testBaseURL = "http://127.0.0.1:12138"

func newService(src adblock.PlaylistSource, launcher adblock.Launcher) *adblock.Service {
	return adblock.New(src, launcher)
}

const adPlaylist = "#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:3,\n/video/adjump/time/1.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"

func TestAnalyseFiltersPlaylist(t *testing.T) {
	src := &fakeSource{
		body:  []byte(adPlaylist),
		final: mustURL(t, "https://example.com/v/index.m3u8"),
	}
	res, err := newService(src, &fakeLauncher{}).Analyse(context.Background(), "https://example.com/v/index.m3u8", testBaseURL)
	if err != nil {
		t.Fatalf("Analyse: %v", err)
	}
	if res.Stats.Segments != 3 || res.Stats.Dropped != 1 || res.Stats.Kept != 2 {
		t.Fatalf("stats = %+v", res.Stats)
	}
	want := "http://127.0.0.1:12138/api/bf/adblock/playlist?url=https%3A%2F%2Fexample.com%2Fv%2Findex.m3u8"
	if res.PlayURL != want {
		t.Fatalf("playUrl = %q, want %q", res.PlayURL, want)
	}
}

func TestPlaylistReturnsFilteredBody(t *testing.T) {
	src := &fakeSource{
		body:  []byte(adPlaylist),
		final: mustURL(t, "https://example.com/v/index.m3u8"),
	}
	body, err := newService(src, &fakeLauncher{}).Playlist(context.Background(), "https://example.com/v/index.m3u8")
	if err != nil {
		t.Fatalf("Playlist: %v", err)
	}
	if bytes.Contains(body, []byte("adjump")) {
		t.Fatalf("ad survived:\n%s", body)
	}
	if !bytes.Contains(body, []byte("https://example.com/v/0000000.ts")) {
		t.Fatalf("segment URI not absolute:\n%s", body)
	}
}

func TestAnalyseErrors(t *testing.T) {
	base := mustURL(t, "https://example.com/v/index.m3u8")
	cases := []struct {
		name string
		url  string
		src  *fakeSource
		want error
	}{
		{"bad scheme", "ftp://example.com/x.m3u8", &fakeSource{final: base}, adblock.ErrBadURL},
		{"no scheme", "example.com/x.m3u8", &fakeSource{final: base}, adblock.ErrBadURL},
		{"upstream fails", "https://example.com/v/index.m3u8", &fakeSource{err: errors.New("boom")}, adblock.ErrUpstream},
		{"not a playlist", "https://example.com/v/index.m3u8", &fakeSource{body: []byte("<html>"), final: base}, adblock.ErrInvalidPlaylist},
		{"live stream", "https://example.com/v/index.m3u8", &fakeSource{body: []byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n"), final: base}, adblock.ErrUnsupported},
		{
			"separate audio rendition",
			"https://example.com/v/index.m3u8",
			&fakeSource{
				body:  []byte("#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aac\",NAME=\"zh\",URI=\"audio/zh.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO=\"aac\"\nv/index.m3u8\n"),
				final: base,
			},
			adblock.ErrUnsupported,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := newService(tc.src, &fakeLauncher{}).Analyse(context.Background(), tc.url, testBaseURL); !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}
}

type scriptedSource struct {
	calls         int
	urls          []string
	master, media []byte
}

func (s *scriptedSource) Fetch(_ context.Context, raw string) ([]byte, *url.URL, error) {
	s.calls++
	s.urls = append(s.urls, raw)
	if s.calls == 1 {
		final, _ := url.Parse("https://example.com/v/index.m3u8")
		return s.master, final, nil
	}
	final, _ := url.Parse("https://example.com/v/high/index.m3u8")
	return s.media, final, nil
}

func TestAnalyseFollowsMasterPlaylist(t *testing.T) {
	src := &scriptedSource{
		master: []byte("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nhigh/index.m3u8\n"),
		media:  []byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"),
	}
	res, err := newService(src, &fakeLauncher{}).Analyse(context.Background(), "https://example.com/v/index.m3u8", testBaseURL)
	if err != nil {
		t.Fatalf("Analyse: %v", err)
	}
	if src.calls != 2 || src.urls[1] != "https://example.com/v/high/index.m3u8" {
		t.Fatalf("fetches = %d %v", src.calls, src.urls)
	}
	if res.Stats.Segments != 2 || res.Stats.Dropped != 0 {
		t.Fatalf("stats = %+v", res.Stats)
	}
}

func TestOpenRefusesNonHTTPURLs(t *testing.T) {
	launcher := &fakeLauncher{}
	svc := newService(&fakeSource{}, launcher)
	if err := svc.Open("file:///etc/passwd"); !errors.Is(err, adblock.ErrBadURL) {
		t.Fatalf("err = %v, want ErrBadURL", err)
	}
	if len(launcher.opened) != 0 {
		t.Fatalf("launcher called with %v", launcher.opened)
	}
}

func TestOpenPassesURLToLauncher(t *testing.T) {
	launcher := &fakeLauncher{}
	svc := newService(&fakeSource{}, launcher)
	target := "http://127.0.0.1:12138/api/bf/adblock/playlist?url=https%3A%2F%2Fexample.com%2Fv%2Findex.m3u8"
	if err := svc.Open(target); err != nil {
		t.Fatalf("Open: %v", err)
	}
	if len(launcher.opened) != 1 || launcher.opened[0] != target {
		t.Fatalf("opened = %v", launcher.opened)
	}
}

func TestPlayURLRoundTripsThroughURLEncoding(t *testing.T) {
	source := "https://example.com/v/a b/index.m3u8?token=x&y=1"
	playURL := adblock.New(&fakeSource{}, &fakeLauncher{}).PlayURL(source, testBaseURL)

	parsed, err := url.Parse(playURL)
	if err != nil {
		t.Fatalf("parse playUrl: %v", err)
	}
	if got := parsed.Query().Get("url"); got != source {
		t.Fatalf("decoded url = %q, want %q", got, source)
	}
	if !strings.HasPrefix(playURL, "http://127.0.0.1:12138/api/bf/adblock/playlist?url=") {
		t.Fatalf("playUrl = %q", playURL)
	}
}
