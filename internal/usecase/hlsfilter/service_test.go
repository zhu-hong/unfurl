package hlsfilter_test

import (
	"bytes"
	"context"
	"errors"
	"net/url"
	"testing"
	"time"

	"local/unfurl/internal/repo/memsession"
	"local/unfurl/internal/usecase/hlsfilter"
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

func newService(src hlsfilter.PlaylistSource, launcher hlsfilter.Launcher) *hlsfilter.Service {
	return hlsfilter.New(src, memsession.New(time.Hour, time.Now), launcher, "http://127.0.0.1:12138", time.Now)
}

func TestCreateFiltersAndStoresSession(t *testing.T) {
	src := &fakeSource{
		body:  []byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:3,\n/video/adjump/time/1.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"),
		final: mustURL(t, "https://example.com/v/index.m3u8"),
	}
	svc := newService(src, &fakeLauncher{})

	res, err := svc.Create(context.Background(), "https://example.com/v/index.m3u8")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if res.Stats.Segments != 3 || res.Stats.Dropped != 1 || res.Stats.Kept != 2 {
		t.Fatalf("stats = %+v", res.Stats)
	}
	if res.PlayURL != "http://127.0.0.1:12138/hls/"+res.ID+"/index.m3u8" {
		t.Fatalf("playUrl = %q", res.PlayURL)
	}

	body, err := svc.Playlist(res.ID)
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

func TestCreateErrors(t *testing.T) {
	base := mustURL(t, "https://example.com/v/index.m3u8")
	cases := []struct {
		name string
		url  string
		src  *fakeSource
		want error
	}{
		{"bad scheme", "ftp://example.com/x.m3u8", &fakeSource{final: base}, hlsfilter.ErrBadURL},
		{"no scheme", "example.com/x.m3u8", &fakeSource{final: base}, hlsfilter.ErrBadURL},
		{"upstream fails", "https://example.com/v/index.m3u8", &fakeSource{err: errors.New("boom")}, hlsfilter.ErrUpstream},
		{"not a playlist", "https://example.com/v/index.m3u8", &fakeSource{body: []byte("<html>"), final: base}, hlsfilter.ErrInvalidPlaylist},
		{"live stream", "https://example.com/v/index.m3u8", &fakeSource{body: []byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n"), final: base}, hlsfilter.ErrUnsupported},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := newService(tc.src, &fakeLauncher{}).Create(context.Background(), tc.url); !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestPlaylistUnknownSession(t *testing.T) {
	svc := newService(&fakeSource{}, &fakeLauncher{})
	if _, err := svc.Playlist("nope"); !errors.Is(err, hlsfilter.ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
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

func TestCreateFollowsMasterPlaylist(t *testing.T) {
	src := &scriptedSource{
		master: []byte("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nhigh/index.m3u8\n"),
		media:  []byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"),
	}
	res, err := newService(src, &fakeLauncher{}).Create(context.Background(), "https://example.com/v/index.m3u8")
	if err != nil {
		t.Fatalf("Create: %v", err)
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
	if err := svc.Open("file:///etc/passwd"); !errors.Is(err, hlsfilter.ErrBadURL) {
		t.Fatalf("err = %v, want ErrBadURL", err)
	}
	if len(launcher.opened) != 0 {
		t.Fatalf("launcher called with %v", launcher.opened)
	}
}

func TestOpenPassesURLToLauncher(t *testing.T) {
	launcher := &fakeLauncher{}
	svc := newService(&fakeSource{}, launcher)
	if err := svc.Open("http://127.0.0.1:12138/hls/x/index.m3u8"); err != nil {
		t.Fatalf("Open: %v", err)
	}
	if len(launcher.opened) != 1 || launcher.opened[0] != "http://127.0.0.1:12138/hls/x/index.m3u8" {
		t.Fatalf("opened = %v", launcher.opened)
	}
}

func TestCreateRejectsMasterWithSeparateAudio(t *testing.T) {
	src := &fakeSource{
		body:  []byte("#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aac\",NAME=\"zh\",URI=\"audio/zh.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO=\"aac\"\nv/index.m3u8\n"),
		final: mustURL(t, "https://example.com/v/index.m3u8"),
	}
	if _, err := newService(src, &fakeLauncher{}).Create(context.Background(), "https://example.com/v/index.m3u8"); !errors.Is(err, hlsfilter.ErrUnsupported) {
		t.Fatalf("err = %v, want ErrUnsupported", err)
	}
	if src.calls != 1 {
		t.Fatalf("fetched %d times, want 1", src.calls)
	}
}
