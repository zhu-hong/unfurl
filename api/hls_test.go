package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/repo/memsession"
	"local/unfurl/internal/repo/remoteplaylist"
	"local/unfurl/internal/usecase/hlsfilter"
)

type stubLauncher struct{ err error }

func (s *stubLauncher) Open(string) error { return s.err }

func newTestService(source hlsfilter.PlaylistSource, launcher hlsfilter.Launcher) *hlsfilter.Service {
	return hlsfilter.New(source, memsession.New(time.Hour, time.Now), launcher, "http://127.0.0.1:12138", time.Now)
}

func newTestEngine(t *testing.T, upstream *httptest.Server, launcher hlsfilter.Launcher) *gin.Engine {
	t.Helper()
	svc := newTestService(remoteplaylist.New(upstream.Client()), launcher)
	return NewRouter(http.NotFoundHandler(), Deps{HLS: svc})
}

func TestCreateSessionEndpoint(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:3,\n/video/adjump/time/1.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"))
	}))
	defer upstream.Close()

	engine := newTestEngine(t, upstream, &stubLauncher{})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/hls/sessions", strings.NewReader(`{"url":"`+upstream.URL+`/index.m3u8"}`))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	var body struct {
		ID      string `json:"id"`
		PlayURL string `json:"playUrl"`
		Stats   struct {
			Segments       int      `json:"segments"`
			Kept           int      `json:"kept"`
			Dropped        int      `json:"dropped"`
			SourceDuration float64  `json:"sourceDuration"`
			KeptDuration   float64  `json:"keptDuration"`
			Warnings       []string `json:"warnings"`
		} `json:"stats"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.ID == "" {
		t.Fatal("empty id")
	}
	if body.PlayURL != "http://127.0.0.1:12138/hls/"+body.ID+"/index.m3u8" {
		t.Fatalf("playUrl = %q", body.PlayURL)
	}
	if body.Stats.Segments != 3 || body.Stats.Dropped != 1 || body.Stats.Kept != 2 {
		t.Fatalf("stats = %+v", body.Stats)
	}
	if body.Stats.Warnings == nil {
		t.Fatal("warnings is null, want []")
	}

	rec = httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/hls/"+body.ID+"/index.m3u8", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("playlist status = %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/vnd.apple.mpegurl" {
		t.Fatalf("content-type = %q", ct)
	}
	if strings.Contains(rec.Body.String(), "adjump") {
		t.Fatalf("ad survived:\n%s", rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), upstream.URL+"/0000000.ts") {
		t.Fatalf("segment URI not absolute to source:\n%s", rec.Body.String())
	}
}

func TestCORSPreflight(t *testing.T) {
	engine := NewRouter(http.NotFoundHandler(), Deps{})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodOptions, "/api/hls/sessions", nil)
	req.Header.Set("Origin", "wails://wails")
	req.Header.Set("Access-Control-Request-Method", http.MethodPost)
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("allow-origin = %q", got)
	}
	if got := rec.Header().Get("Access-Control-Allow-Headers"); !strings.Contains(got, "Content-Type") {
		t.Fatalf("allow-headers = %q", got)
	}
}

func TestCreateSessionRejectsBadBody(t *testing.T) {
	engine := NewRouter(http.NotFoundHandler(), Deps{HLS: newTestService(nil, &stubLauncher{})})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/hls/sessions", strings.NewReader("{"))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if !strings.Contains(rec.Body.String(), "bad_url") {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestPlaylistUnknownSessionReturns404(t *testing.T) {
	engine := NewRouter(http.NotFoundHandler(), Deps{HLS: newTestService(nil, &stubLauncher{})})

	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/hls/nope/index.m3u8", nil))

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
	if !strings.Contains(rec.Body.String(), "not_found") {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestOpenEndpointMapsPlayerUnavailable(t *testing.T) {
	upstream := httptest.NewServer(http.NotFoundHandler())
	defer upstream.Close()
	engine := newTestEngine(t, upstream, &stubLauncher{err: hlsfilter.ErrPlayerUnavailable})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/hls/open", strings.NewReader(`{"url":"http://127.0.0.1:12138/hls/x/index.m3u8"}`))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusNotImplemented {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "player_unavailable") {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestCreateSessionMapsPlaylistErrors(t *testing.T) {
	cases := []struct {
		name     string
		upstream int
		body     string
		want     int
		code     string
	}{
		{
			name:     "invalid playlist",
			upstream: http.StatusOK,
			body:     "<html>403 Forbidden</html>",
			want:     http.StatusUnprocessableEntity,
			code:     "invalid_playlist",
		},
		{
			name:     "live stream",
			upstream: http.StatusOK,
			body:     "#EXTM3U\n#EXTINF:2,\n0000000.ts\n",
			want:     http.StatusUnprocessableEntity,
			code:     "unsupported",
		},
		{
			name:     "separate audio rendition",
			upstream: http.StatusOK,
			body:     "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aac\",NAME=\"zh\",URI=\"audio/zh.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO=\"aac\"\nv/index.m3u8\n",
			want:     http.StatusUnprocessableEntity,
			code:     "unsupported",
		},
		{
			name:     "upstream status",
			upstream: http.StatusNotFound,
			want:     http.StatusBadGateway,
			code:     "upstream_error",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.upstream)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer upstream.Close()

			engine := newTestEngine(t, upstream, &stubLauncher{})
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/api/hls/sessions", strings.NewReader(`{"url":"`+upstream.URL+`/index.m3u8"}`))
			req.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(rec, req)

			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", rec.Code, tc.want, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), tc.code) {
				t.Fatalf("body = %s, want code %q", rec.Body.String(), tc.code)
			}
		})
	}
}
