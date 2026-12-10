package api

import (
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/repo/chatfiles"
	"local/unfurl/internal/repo/remotehttp"
	"local/unfurl/internal/usecase/adblock"
	"local/unfurl/internal/usecase/chat"
)

type stubLauncher struct{ err error }

func (s *stubLauncher) Open(string) error { return s.err }

const adPlaylist = "#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:3,\n/video/adjump/time/1.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"

func newTestService(source adblock.PlaylistSource, launcher adblock.Launcher) *adblock.Service {
	return adblock.New(source, launcher)
}

func newTestEngine(upstream *httptest.Server, launcher adblock.Launcher) *gin.Engine {
	store, err := chatfiles.NewTemp()
	if err != nil {
		panic(err)
	}
	if _, err := store.Put("probe-file", "probe.txt", "text/plain", []byte("probe")); err != nil {
		panic(err)
	}
	return NewRouter(http.NotFoundHandler(), Deps{
		AdBlock:       newTestService(remotehttp.New(upstream.Client()), launcher),
		Subscriptions: newTestSubscriptionService(),
		Chat:          chat.NewHub(20),
		ChatFiles:     store,
	})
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
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/bf/adblock/analyze?url="+url.QueryEscape(source), nil))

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
	want := "http://example.com/api/bf/adblock/playlist?url=" + url.QueryEscape(upstream.URL+"/index.m3u8")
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

func TestCORSPreflight(t *testing.T) {
	engine := NewRouter(http.NotFoundHandler(), Deps{})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodOptions, "/api/bf/adblock/analyze", nil)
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
			code:     CodeAdBlockInvalidPlaylist,
		},
		{
			name:     "live stream",
			upstream: http.StatusOK,
			body:     "#EXTM3U\n#EXTINF:2,\n0000000.ts\n",
			want:     http.StatusUnprocessableEntity,
			code:     CodeAdBlockUnsupported,
		},
		{
			name:     "separate audio rendition",
			upstream: http.StatusOK,
			body:     "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aac\",NAME=\"zh\",URI=\"audio/zh.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO=\"aac\"\nv/index.m3u8\n",
			want:     http.StatusUnprocessableEntity,
			code:     CodeAdBlockUnsupported,
		},
		{
			name:     "upstream status",
			upstream: http.StatusNotFound,
			want:     http.StatusBadGateway,
			code:     CodeAdBlockUpstreamError,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			upstream := newPlaylistServer(tc.body, tc.upstream)
			defer upstream.Close()

			engine := newTestEngine(upstream, &stubLauncher{})
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/bf/adblock/analyze?url="+url.QueryEscape(upstream.URL+"/index.m3u8"), nil))

			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", rec.Code, tc.want, rec.Body.String())
			}
			if got := decodeError(t, rec).Code; got != tc.code {
				t.Fatalf("code = %q, want %q (body %s)", got, tc.code, rec.Body.String())
			}
		})
	}
}

// 播放地址必须跟随调用方实际访问的主机：局域网设备拿到的不能是它自己的回环地址。
func TestAnalysePlayURLUsesRequestHost(t *testing.T) {
	upstream := newPlaylistServer(adPlaylist, http.StatusOK)
	defer upstream.Close()
	engine := newTestEngine(upstream, &stubLauncher{})

	source := upstream.URL + "/index.m3u8"
	cases := []struct {
		name string
		host string
		tls  bool
		want string
	}{
		{
			name: "局域网",
			host: "192.168.1.7:12138",
			want: "http://192.168.1.7:12138/api/bf/adblock/playlist?url=" + url.QueryEscape(source),
		},
		{
			name: "TLS",
			host: "unfurl.example",
			tls:  true,
			want: "https://unfurl.example/api/bf/adblock/playlist?url=" + url.QueryEscape(source),
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/bf/adblock/analyze?url="+url.QueryEscape(source), nil)
			req.Host = tc.host
			if tc.tls {
				req.TLS = &tls.ConnectionState{}
			}
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
			}
			var body analyseResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("decode: %v", err)
			}
			if body.PlayURL != tc.want {
				t.Fatalf("playUrl = %q, want %q", body.PlayURL, tc.want)
			}
		})
	}
}
