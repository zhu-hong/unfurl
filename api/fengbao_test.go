package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/repo/remoteplaylist"
	"local/unfurl/internal/usecase/fengbao"
)

type stubLauncher struct{ err error }

func (s *stubLauncher) Open(string) error { return s.err }

const adPlaylist = "#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:3,\n/video/adjump/time/1.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"

func newTestService(source fengbao.PlaylistSource, launcher fengbao.Launcher) *fengbao.Service {
	return fengbao.New(source, launcher, "http://127.0.0.1:12138")
}

func newTestEngine(upstream *httptest.Server, launcher fengbao.Launcher) *gin.Engine {
	return NewRouter(http.NotFoundHandler(), Deps{Fengbao: newTestService(remoteplaylist.New(upstream.Client()), launcher)})
}

func newPlaylistServer(body string, status int) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
}

// analyse asks the API to filter source and returns the decoded response.
func analyse(t *testing.T, engine *gin.Engine, source string) (int, analyseResponse, string) {
	t.Helper()
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/analyze?url="+url.QueryEscape(source), nil))

	var body analyseResponse
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode: %v", err)
		}
	}
	return rec.Code, body, rec.Body.String()
}

func TestAnalyseEndpoint(t *testing.T) {
	upstream := newPlaylistServer(adPlaylist, http.StatusOK)
	defer upstream.Close()
	engine := newTestEngine(upstream, &stubLauncher{})

	status, body, raw := analyse(t, engine, upstream.URL+"/index.m3u8")
	if status != http.StatusOK {
		t.Fatalf("status = %d, body = %s", status, raw)
	}
	want := "http://127.0.0.1:12138/api/fengbao/playlist?url=" + url.QueryEscape(upstream.URL+"/index.m3u8")
	if body.PlayURL != want {
		t.Fatalf("playUrl = %q, want %q", body.PlayURL, want)
	}
	if body.Stats.Segments != 3 || body.Stats.Dropped != 1 || body.Stats.Kept != 2 {
		t.Fatalf("stats = %+v", body.Stats)
	}
	if body.Stats.Warnings == nil {
		t.Fatal("warnings is null, want []")
	}
}

// The advertised play URL has to work on its own: that is the whole point of
// dropping sessions.
func TestPlayURLServesFilteredPlaylist(t *testing.T) {
	upstream := newPlaylistServer(adPlaylist, http.StatusOK)
	defer upstream.Close()
	engine := newTestEngine(upstream, &stubLauncher{})

	_, body, raw := analyse(t, engine, upstream.URL+"/index.m3u8")
	if body.PlayURL == "" {
		t.Fatalf("no playUrl in %s", raw)
	}

	parsed, err := url.Parse(body.PlayURL)
	if err != nil {
		t.Fatalf("parse playUrl: %v", err)
	}
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, parsed.RequestURI(), nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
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

func TestAnalyseMissingURLEndpoint(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/analyze", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if !strings.Contains(rec.Body.String(), "bad_url") {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestCORSPreflight(t *testing.T) {
	engine := NewRouter(http.NotFoundHandler(), Deps{})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodOptions, "/api/fengbao/analyze", nil)
	req.Header.Set("Origin", "wails://wails")
	req.Header.Set("Access-Control-Request-Method", http.MethodGet)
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

func TestOpenEndpointMapsPlayerUnavailable(t *testing.T) {
	upstream := newPlaylistServer("", http.StatusOK)
	defer upstream.Close()
	engine := newTestEngine(upstream, &stubLauncher{err: fengbao.ErrPlayerUnavailable})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader(`{"url":"http://127.0.0.1:12138/api/fengbao/playlist?url=x"}`))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusNotImplemented {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "player_unavailable") {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestAnalyseMapsPlaylistErrors(t *testing.T) {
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
			upstream := newPlaylistServer(tc.body, tc.upstream)
			defer upstream.Close()

			engine := newTestEngine(upstream, &stubLauncher{})
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/analyze?url="+url.QueryEscape(upstream.URL+"/index.m3u8"), nil))

			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", rec.Code, tc.want, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), tc.code) {
				t.Fatalf("body = %s, want code %q", rec.Body.String(), tc.code)
			}
		})
	}
}
