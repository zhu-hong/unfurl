package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/usecase/fengbao"
	"local/unfurl/internal/usecase/subscription"
)

// decodeError requires a protocol-shaped error body and returns it.
func decodeError(t *testing.T, rec *httptest.ResponseRecorder) errorBody {
	t.Helper()
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Fatalf("content-type = %q, want JSON", ct)
	}
	var body errorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body is not an error envelope: %v (%s)", err, rec.Body.String())
	}
	return body.Error
}

func TestAnalyseMissingURLErrorCode(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/analyze", nil))

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

func TestPlaylistMissingURLErrorCode(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/playlist", nil))

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

func TestOpenRejectsNonJSONBody(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader("not json"))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeBadRequest {
		t.Fatalf("code = %q, want %q", got, CodeBadRequest)
	}
}

func TestOpenRejectsEmptyURL(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

// The usecase only returns known errors over HTTP, so the 500 branch needs a
// direct call to keep CodeInternal covered by a test.
func TestUnknownUsecaseErrorIsInternal(t *testing.T) {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	abortWithUsecaseError(c, errors.New("boom"))

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
	if got := decodeError(t, rec).Code; got != CodeInternal {
		t.Fatalf("code = %q, want %q", got, CodeInternal)
	}
}

// apiProbe describes one /api endpoint far enough to call it successfully and
// to know what a successful response must look like.
type apiProbe struct {
	method      string
	path        func(upstreamURL string) string
	route       string // route template for the coverage table; empty means path is the template
	body        func(upstreamURL string) string
	want        string // "json", "raw" (non-JSON body) or "empty" (204)
	contentType string // required when want is "raw"
	status      int    // expected success status; 0 means 200
	failurePath string // path for the malformed probe; empty means the same as path
	skipFailure bool   // true when no malformed request can be built
}

var apiEndpoints = []apiProbe{
	{
		method: http.MethodGet,
		path: func(u string) string {
			return "/api/fengbao/analyze?url=" + url.QueryEscape(u+"/index.m3u8")
		},
		want: "json",
	},
	{
		method:      http.MethodGet,
		path:        func(u string) string { return "/api/fengbao/playlist?url=" + url.QueryEscape(u+"/index.m3u8") },
		want:        "raw",
		contentType: "application/vnd.apple.mpegurl",
	},
	{
		method: http.MethodPost,
		path:   func(string) string { return "/api/fengbao/open" },
		body:   func(u string) string { return `{"url":"` + u + `/index.m3u8"}` },
		want:   "empty",
	},
	{
		method:      http.MethodGet,
		path:        func(string) string { return "/api/fengbao/subscriptions" },
		want:        "json",
		skipFailure: true,
	},
	{
		method: http.MethodPost,
		path:   func(string) string { return "/api/fengbao/subscriptions" },
		body:   func(u string) string { return `{"url":"` + u + `/detail"}` },
		want:   "json",
		status: http.StatusCreated,
	},
	{
		method: http.MethodPatch,
		path:   func(string) string { return "/api/fengbao/subscriptions/probe" },
		route:  "/api/fengbao/subscriptions/:id",
		body:   func(string) string { return `{"name":"probe"}` },
		want:   "json",
	},
	{
		method:      http.MethodPost,
		path:        func(string) string { return "/api/fengbao/subscriptions/probe/refresh" },
		route:       "/api/fengbao/subscriptions/:id/refresh",
		want:        "json",
		failurePath: "/api/fengbao/subscriptions/missing/refresh",
	},
	{
		method:      http.MethodPost,
		path:        func(string) string { return "/api/fengbao/subscriptions/probe/save" },
		route:       "/api/fengbao/subscriptions/:id/save",
		want:        "json",
		failurePath: "/api/fengbao/subscriptions/missing/save",
	},
	{
		method:      http.MethodGet,
		path:        func(string) string { return "/api/fengbao/subscriptions/probe/playlist.m3u" },
		route:       "/api/fengbao/subscriptions/:id/playlist.m3u",
		want:        "raw",
		contentType: "audio/x-mpegurl",
		failurePath: "/api/fengbao/subscriptions/missing/playlist.m3u",
	},
	{
		method:      http.MethodDelete,
		path:        func(string) string { return "/api/fengbao/subscriptions/probe" },
		route:       "/api/fengbao/subscriptions/:id",
		want:        "empty",
		failurePath: "/api/fengbao/subscriptions/missing",
	},
}

// barePath strips the query so a probe can be turned into a malformed request.
func (p apiProbe) barePath(upstreamURL string) string {
	return strings.SplitN(p.path(upstreamURL), "?", 2)[0]
}

// routePath is the template compared against engine.Routes, so :id routes and
// concrete probe paths line up.
func (p apiProbe) routePath(upstreamURL string) string {
	if p.route != "" {
		return p.route
	}
	return p.barePath(upstreamURL)
}

func TestAPIEndpointProtocolCoverage(t *testing.T) {
	upstream := newPlaylistServer(adPlaylist, http.StatusOK)
	defer upstream.Close()
	engine := newTestEngine(upstream, &stubLauncher{})

	registered := map[string]bool{}
	for _, r := range engine.Routes() {
		if isAPIPath(r.Path) {
			registered[r.Method+" "+r.Path] = true
		}
	}
	probed := map[string]bool{}
	for _, p := range apiEndpoints {
		probed[p.method+" "+p.routePath(upstream.URL)] = true
	}
	for key := range registered {
		if !probed[key] {
			t.Errorf("API route %s has no probe; register it in apiEndpoints", key)
		}
	}
	for key := range probed {
		if !registered[key] {
			t.Errorf("apiEndpoints lists %s but the router has no such route", key)
		}
	}

	for _, p := range apiEndpoints {
		t.Run("success "+p.method+" "+p.barePath(upstream.URL), func(t *testing.T) {
			rec := httptest.NewRecorder()
			var body io.Reader
			if p.body != nil {
				body = strings.NewReader(p.body(upstream.URL))
			}
			req := httptest.NewRequest(p.method, p.path(upstream.URL), body)
			if p.body != nil {
				req.Header.Set("Content-Type", "application/json")
			}
			engine.ServeHTTP(rec, req)

			switch p.want {
			case "empty":
				if rec.Code != http.StatusNoContent {
					t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
				}
				if rec.Body.Len() != 0 {
					t.Fatalf("body = %q, want empty", rec.Body.String())
				}
			case "raw":
				if rec.Code != http.StatusOK {
					t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
				}
				if ct := rec.Header().Get("Content-Type"); ct != p.contentType {
					t.Fatalf("content-type = %q, want %q", ct, p.contentType)
				}
			case "json":
				wantStatus := p.status
				if wantStatus == 0 {
					wantStatus = http.StatusOK
				}
				if rec.Code != wantStatus {
					t.Fatalf("status = %d, want %d (body = %s)", rec.Code, wantStatus, rec.Body.String())
				}
				if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
					t.Fatalf("content-type = %q, want JSON", ct)
				}
				if !json.Valid(rec.Body.Bytes()) {
					t.Fatalf("body is not JSON: %s", rec.Body.String())
				}
			default:
				t.Fatalf("probe %s %s has unknown want %q", p.method, p.barePath(upstream.URL), p.want)
			}
		})
	}

	// Every endpoint must also fail with the protocol envelope when the
	// request is malformed; exception endpoints are no exception here.
	for _, p := range apiEndpoints {
		t.Run("failure "+p.method+" "+p.barePath(upstream.URL), func(t *testing.T) {
			if p.skipFailure {
				t.Skip("no malformed request can be built for this endpoint")
			}
			failurePath := p.barePath(upstream.URL)
			if p.failurePath != "" {
				failurePath = p.failurePath
			}
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(p.method, failurePath, nil)
			engine.ServeHTTP(rec, req)

			if rec.Code >= 200 && rec.Code < 300 {
				t.Fatalf("malformed request succeeded with %d", rec.Code)
			}
			if got := decodeError(t, rec).Code; got == "" {
				t.Fatal("error envelope has an empty code")
			}
		})
	}
}

// A panicking handler must still answer with the protocol envelope: gin's
// default recovery writes an empty 500 body, which the frontend can only
// report as a generic protocol error.
func TestRecoveryReturnsInternalEnvelope(t *testing.T) {
	engine := gin.New()
	engine.Use(recoveryMiddleware(io.Discard))
	engine.GET("/boom", func(*gin.Context) { panic("boom") })

	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/boom", nil))

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
	if got := decodeError(t, rec).Code; got != CodeInternal {
		t.Fatalf("code = %q, want %q", got, CodeInternal)
	}
}

// protocolCodes lists every server-side code the protocol defines. A constant
// nobody can trigger is a contract without an implementation.
var protocolCodes = []string{
	CodeNotFound,
	CodeMethodNotAllowed,
	CodeBadRequest,
	CodeFengbaoBadURL,
	CodeFengbaoInvalidPlaylist,
	CodeFengbaoUnsupported,
	CodeFengbaoPlayerUnavailable,
	CodeFengbaoUpstreamError,
	CodeSubscriptionBadURL,
	CodeSubscriptionDuplicate,
	CodeSubscriptionNotFound,
	CodeSubscriptionUpstream,
	CodeSubscriptionInvalidPage,
	CodeSubscriptionSaveFailed,
	CodeInternal,
}

func TestEveryProtocolCodeIsProduced(t *testing.T) {
	ok := newPlaylistServer(adPlaylist, http.StatusOK)
	defer ok.Close()
	notFound := newPlaylistServer("", http.StatusNotFound)
	defer notFound.Close()
	html := newPlaylistServer("<html>403 Forbidden</html>", http.StatusOK)
	defer html.Close()
	live := newPlaylistServer("#EXTM3U\n#EXTINF:2,\n0000000.ts\n", http.StatusOK)
	defer live.Close()

	okEngine := newTestEngine(ok, &stubLauncher{})
	notFoundEngine := newTestEngine(notFound, &stubLauncher{})
	htmlEngine := newTestEngine(html, &stubLauncher{})
	liveEngine := newTestEngine(live, &stubLauncher{})
	unavailableEngine := newTestEngine(ok, &stubLauncher{err: fengbao.ErrPlayerUnavailable})
	subscriptionUpstreamEngine := newSubscriptionEngine(subscription.New(
		&fakePageSource{err: errors.New("boom")},
		newMemoryStore(),
		&fakeSaver{},
		"http://127.0.0.1:12138",
	))
	subscriptionInvalidEngine := newSubscriptionEngine(subscription.New(
		&fakePageSource{body: []byte(`<html><body>no playlist</body></html>`), final: mustParseURL()},
		newMemoryStore(),
		&fakeSaver{},
		"http://127.0.0.1:12138",
	))
	subscriptionSaveEngine := newSubscriptionEngine(subscription.New(
		&fakePageSource{body: subscriptionPageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8"), final: mustParseURL()},
		newMemoryStore(seedSubscription()),
		&fakeSaver{err: errors.New("disk full")},
		"http://127.0.0.1:12138",
	))

	analyze := func(source string) *http.Request {
		return httptest.NewRequest(http.MethodGet,
			"/api/fengbao/analyze?url="+url.QueryEscape(source+"/index.m3u8"), nil)
	}
	openBody := `{"url":"` + ok.URL + `/index.m3u8"}`

	triggers := []struct {
		code   string
		engine *gin.Engine
		req    *http.Request
	}{
		{CodeNotFound, okEngine, httptest.NewRequest(http.MethodGet, "/api/does-not-exist", nil)},
		{CodeMethodNotAllowed, okEngine, httptest.NewRequest(http.MethodPost, "/api/fengbao/analyze", nil)},
		{CodeBadRequest, okEngine, httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader("nope"))},
		{CodeFengbaoBadURL, okEngine, httptest.NewRequest(http.MethodGet, "/api/fengbao/analyze", nil)},
		{CodeFengbaoInvalidPlaylist, htmlEngine, analyze(html.URL)},
		{CodeFengbaoUnsupported, liveEngine, analyze(live.URL)},
		{CodeFengbaoUpstreamError, notFoundEngine, analyze(notFound.URL)},
		{CodeFengbaoPlayerUnavailable, unavailableEngine, httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader(openBody))},
		{CodeSubscriptionBadURL, okEngine, httptest.NewRequest(http.MethodPost, "/api/fengbao/subscriptions", strings.NewReader(`{"url":"ftp://x"}`))},
		{CodeSubscriptionDuplicate, okEngine, httptest.NewRequest(http.MethodPost, "/api/fengbao/subscriptions", strings.NewReader(`{"url":"https://example.com/detail"}`))},
		{CodeSubscriptionNotFound, okEngine, httptest.NewRequest(http.MethodDelete, "/api/fengbao/subscriptions/missing", nil)},
		{CodeSubscriptionUpstream, subscriptionUpstreamEngine, httptest.NewRequest(http.MethodPost, "/api/fengbao/subscriptions", strings.NewReader(`{"url":"https://example.com/new"}`))},
		{CodeSubscriptionInvalidPage, subscriptionInvalidEngine, httptest.NewRequest(http.MethodPost, "/api/fengbao/subscriptions", strings.NewReader(`{"url":"https://example.com/new"}`))},
		{CodeSubscriptionSaveFailed, subscriptionSaveEngine, httptest.NewRequest(http.MethodPost, "/api/fengbao/subscriptions/probe/save", nil)},
	}

	produced := map[string]bool{}
	for _, tc := range triggers {
		rec := httptest.NewRecorder()
		if tc.req.Body != nil {
			tc.req.Header.Set("Content-Type", "application/json")
		}
		tc.engine.ServeHTTP(rec, tc.req)
		got := decodeError(t, rec).Code
		if got != tc.code {
			t.Errorf("trigger for %q produced %q", tc.code, got)
		}
		produced[got] = true
	}

	// CodeInternal has no route: it comes from a panicking handler.
	panicEngine := gin.New()
	panicEngine.Use(recoveryMiddleware(io.Discard))
	panicEngine.GET("/boom", func(*gin.Context) { panic("boom") })
	panicRec := httptest.NewRecorder()
	panicEngine.ServeHTTP(panicRec, httptest.NewRequest(http.MethodGet, "/boom", nil))
	if got := decodeError(t, panicRec).Code; got != CodeInternal {
		t.Errorf("panic produced %q, want %q", got, CodeInternal)
	}
	produced[CodeInternal] = true

	for _, code := range protocolCodes {
		if !produced[code] {
			t.Errorf("code %q has no trigger in this test", code)
		}
	}
}
