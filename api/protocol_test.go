package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"

	"local/unfurl/internal/usecase/chatfile"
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
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/bf/adblock/analyze", nil))

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeAdBlockBadURL {
		t.Fatalf("code = %q, want %q", got, CodeAdBlockBadURL)
	}
}

func TestPlaylistMissingURLErrorCode(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/bf/adblock/playlist", nil))

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeAdBlockBadURL {
		t.Fatalf("code = %q, want %q", got, CodeAdBlockBadURL)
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
	want        string // "json", "raw" (non-JSON body), "empty" (204) or "upgrade" (101)
	contentType string // required when want is "raw"
	status      int    // expected success status; 0 means 200
	failurePath string // path for the malformed probe; empty means the same as path
	skipFailure bool   // true when no malformed request can be built
	// prepare runs before a success probe and returns the concrete path to
	// request, for endpoints that need state created first.
	prepare func(t *testing.T, engine *gin.Engine) string
}

var apiEndpoints = []apiProbe{
	{
		method: http.MethodGet,
		path: func(u string) string {
			return "/api/bf/adblock/analyze?url=" + url.QueryEscape(u+"/index.m3u8")
		},
		want: "json",
	},
	{
		method:      http.MethodGet,
		path:        func(u string) string { return "/api/bf/adblock/playlist?url=" + url.QueryEscape(u+"/index.m3u8") },
		want:        "raw",
		contentType: "application/vnd.apple.mpegurl",
	},
	{
		method:      http.MethodGet,
		path:        func(string) string { return "/api/bf/subscriptions" },
		want:        "json",
		skipFailure: true,
	},
	{
		// 排序探针放在创建之前：创建会往测试 store 里加一条，ids 就对不上了。
		method: http.MethodPut,
		path:   func(string) string { return "/api/bf/subscriptions/order" },
		body:   func(string) string { return `{"ids":["probe"]}` },
		want:   "empty",
	},
	{
		method: http.MethodPost,
		path:   func(string) string { return "/api/bf/subscriptions" },
		body:   func(u string) string { return `{"url":"` + u + `/detail"}` },
		want:   "json",
		status: http.StatusCreated,
	},
	{
		method:      http.MethodPost,
		path:        func(string) string { return "/api/bf/subscriptions/probe/refresh" },
		route:       "/api/bf/subscriptions/:id/refresh",
		want:        "json",
		failurePath: "/api/bf/subscriptions/missing/refresh",
	},
	{
		method:      http.MethodPost,
		path:        func(string) string { return "/api/bf/subscriptions/probe/save" },
		route:       "/api/bf/subscriptions/:id/save",
		want:        "json",
		failurePath: "/api/bf/subscriptions/missing/save",
	},
	{
		method:      http.MethodGet,
		path:        func(string) string { return "/api/bf/subscriptions/probe/playlist.m3u" },
		route:       "/api/bf/subscriptions/:id/playlist.m3u",
		want:        "raw",
		contentType: "audio/x-mpegurl",
		failurePath: "/api/bf/subscriptions/missing/playlist.m3u",
	},
	{
		method:      http.MethodDelete,
		path:        func(string) string { return "/api/bf/subscriptions/probe" },
		route:       "/api/bf/subscriptions/:id",
		want:        "empty",
		failurePath: "/api/bf/subscriptions/missing",
	},
	{
		method: http.MethodGet,
		path:   func(string) string { return "/api/chat/ws?id=probe-client&name=probe" },
		want:   "upgrade",
	},
	{
		method:      http.MethodPost,
		path:        func(string) string { return "/api/trackpad/check" },
		want:        "json",
		skipFailure: true,
	},
	{
		method:      http.MethodGet,
		path:        func(string) string { return "/api/capabilities" },
		want:        "json",
		skipFailure: true,
	},
	{
		method: http.MethodGet,
		path:   func(string) string { return "/api/trackpad/ws" },
		want:   "upgrade",
	},
	{
		method: http.MethodPost,
		path:   func(string) string { return "/api/chat/files" },
		body: func(string) string {
			return `{"name":"probe.bin","size":3,"mime":"application/octet-stream","hash":"` + strings.Repeat("a", 64) + `"}`
		},
		want:   "json",
		status: http.StatusCreated,
	},
	{
		method: http.MethodGet,
		path:   func(string) string { return "/api/chat/files/probe" },
		route:  "/api/chat/files/:id",
		prepare: func(t *testing.T, engine *gin.Engine) string {
			return "/api/chat/files/" + probeCreateUpload(t, engine, 3)
		},
		want:        "json",
		failurePath: "/api/chat/files/not-a-valid-id",
	},
	{
		method: http.MethodPut,
		path:   func(string) string { return "/api/chat/files/probe/chunks/0" },
		route:  "/api/chat/files/:id/chunks/:index",
		prepare: func(t *testing.T, engine *gin.Engine) string {
			return "/api/chat/files/" + probeCreateUpload(t, engine, 3) + "/chunks/0"
		},
		body:        func(string) string { return "abc" },
		want:        "empty",
		failurePath: "/api/chat/files/not-a-valid-id/chunks/0",
	},
	{
		method: http.MethodPost,
		path:   func(string) string { return "/api/chat/files/probe/complete" },
		route:  "/api/chat/files/:id/complete",
		prepare: func(t *testing.T, engine *gin.Engine) string {
			return "/api/chat/files/" + probeCreateUpload(t, engine, 0) + "/complete"
		},
		want:        "json",
		failurePath: "/api/chat/files/not-a-valid-id/complete",
	},
	{
		method: http.MethodDelete,
		path:   func(string) string { return "/api/chat/files/probe" },
		route:  "/api/chat/files/:id",
		prepare: func(t *testing.T, engine *gin.Engine) string {
			return "/api/chat/files/" + probeCreateUpload(t, engine, 0)
		},
		want:        "empty",
		failurePath: "/api/chat/files/not-a-valid-id",
	},
	{
		method: http.MethodGet,
		path:   func(string) string { return "/api/chat/files/probe/content" },
		route:  "/api/chat/files/:id/content",
		prepare: func(t *testing.T, engine *gin.Engine) string {
			return "/api/chat/files/" + probeCreateReadyFile(t, engine, "abc") + "/content"
		},
		want:        "raw",
		contentType: "application/octet-stream",
		failurePath: "/api/chat/files/not-a-valid-id/content",
	},
	{
		method: http.MethodHead,
		path:   func(string) string { return "/api/chat/files/probe/content" },
		route:  "/api/chat/files/:id/content",
		prepare: func(t *testing.T, engine *gin.Engine) string {
			return "/api/chat/files/" + probeCreateReadyFile(t, engine, "abc") + "/content"
		},
		want:        "raw",
		contentType: "application/octet-stream",
		failurePath: "/api/chat/files/not-a-valid-id/content",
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
			probePath := p.path(upstream.URL)
			if p.prepare != nil {
				probePath = p.prepare(t, engine)
			}
			req := httptest.NewRequest(p.method, probePath, body)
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
			case "upgrade":
				// A recorder cannot hijack, so the upgrade runs against a real
				// listener and proves the handshake returns 101.
				server := httptest.NewServer(engine)
				defer server.Close()
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + p.path(upstream.URL)
				conn, _, err := websocket.Dial(ctx, wsURL, nil)
				if err != nil {
					t.Fatalf("dial %s: %v", wsURL, err)
				}
				if err := conn.Close(websocket.StatusNormalClosure, ""); err != nil {
					t.Fatalf("close: %v", err)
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
	CodeAdBlockBadURL,
	CodeAdBlockInvalidPlaylist,
	CodeAdBlockUnsupported,
	CodeAdBlockUpstreamError,
	CodeSubscriptionBadURL,
	CodeSubscriptionDuplicate,
	CodeSubscriptionNotFound,
	CodeSubscriptionUpstream,
	CodeSubscriptionInvalidPage,
	CodeSubscriptionSaveFailed,
	CodeTrackpadPermissionRequired,
	CodeFileBadRequest,
	CodeFileDiskFull,
	CodeFileUploadNotFound,
	CodeFileChunkSizeMismatch,
	CodeFileIncomplete,
	CodeFileHashMismatch,
	CodeFileStorageFailed,
	CodeFileNotFound,
	CodeFileGone,
	CodeFileRangeNotSatisfiable,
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
	subscriptionUpstreamEngine := newSubscriptionEngine(subscription.New(
		&fakePageSource{err: errors.New("boom")},
		newMemoryStore(),
		&fakeSaver{},
	))
	subscriptionInvalidEngine := newSubscriptionEngine(subscription.New(
		&fakePageSource{body: []byte(`<html><body>no playlist</body></html>`), final: mustParseURL()},
		newMemoryStore(),
		&fakeSaver{},
	))
	subscriptionSaveEngine := newSubscriptionEngine(subscription.New(
		&fakePageSource{body: subscriptionPageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8"), final: mustParseURL()},
		newMemoryStore(seedSubscription()),
		&fakeSaver{err: errors.New("disk full")},
	))
	permissionEngine := NewRouter(http.NotFoundHandler(), Deps{
		Trackpad: mustTrackpadService(t, false),
	})

	analyze := func(source string) *http.Request {
		return httptest.NewRequest(http.MethodGet,
			"/api/bf/adblock/analyze?url="+url.QueryEscape(source+"/index.m3u8"), nil)
	}

	// File protocol triggers. Each one gets its own engine because a code
	// often needs a service prepared in a specific state.
	newFileEngine := func() (*chatfile.Service, *gin.Engine) {
		service, err := chatfile.New(newTestBlobStore())
		if err != nil {
			t.Fatalf("chatfile.New: %v", err)
		}
		return service, NewRouter(http.NotFoundHandler(), Deps{ChatFiles: service})
	}
	postFile := func(engine *gin.Engine, body string) *http.Request {
		req := httptest.NewRequest(http.MethodPost, "/api/chat/files", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		return req
	}
	hashA := strings.Repeat("a", 64)
	createFile := func(service *chatfile.Service, size int64, hash string) chatfile.File {
		t.Helper()
		status, err := service.Create("a.bin", size, "", hash)
		if err != nil {
			t.Fatalf("prepare upload: %v", err)
		}
		return status.File
	}

	_, badRequestFileEngine := newFileEngine()
	diskFullStore := newTestBlobStore()
	diskFullStore.free = 1
	diskFullService, err := chatfile.New(diskFullStore)
	if err != nil {
		t.Fatalf("chatfile.New disk full: %v", err)
	}
	diskFullFileEngine := NewRouter(http.NotFoundHandler(), Deps{ChatFiles: diskFullService})
	_, uploadNotFoundFileEngine := newFileEngine()

	chunkSizeService, chunkSizeFileEngine := newFileEngine()
	chunkSizeFile := createFile(chunkSizeService, 3, fileSHA256("abc"))
	incompleteService, incompleteFileEngine := newFileEngine()
	incompleteFile := createFile(incompleteService, 3, fileSHA256("abc"))
	notFoundService, notFoundFileEngine := newFileEngine()
	notFoundFile := createFile(notFoundService, 1, fileSHA256("a"))
	hashMismatchService, hashMismatchFileEngine := newFileEngine()
	hashMismatchFile := createFile(hashMismatchService, 3, fileSHA256("other"))
	if _, err := hashMismatchService.WriteChunk(hashMismatchFile.ID, 0, []byte("abc")); err != nil {
		t.Fatalf("prepare hash mismatch chunk: %v", err)
	}

	rangeService, rangeFileEngine := newFileEngine()
	rangeFile := createFile(rangeService, 1, fileSHA256("a"))
	if _, err := rangeService.WriteChunk(rangeFile.ID, 0, []byte("a")); err != nil {
		t.Fatalf("prepare range chunk: %v", err)
	}
	if _, err := rangeService.Complete(rangeFile.ID); err != nil {
		t.Fatalf("prepare range complete: %v", err)
	}
	rangeRequest := httptest.NewRequest(http.MethodGet, "/api/chat/files/"+rangeFile.ID+"/content", nil)
	rangeRequest.Header.Set("Range", "bytes=5-")

	goneService, goneFileEngine := newFileEngine()
	gonePath := filepath.Join(t.TempDir(), "gone.bin")
	if err := os.WriteFile(gonePath, []byte("x"), 0o644); err != nil {
		t.Fatalf("prepare gone source: %v", err)
	}
	goneFile, err := goneService.RegisterLinked(gonePath)
	if err != nil {
		t.Fatalf("prepare gone file: %v", err)
	}
	if err := os.WriteFile(gonePath, []byte("y"), 0o644); err != nil {
		t.Fatalf("change gone source: %v", err)
	}
	changedAt := time.Now().Add(time.Hour)
	if err := os.Chtimes(gonePath, changedAt, changedAt); err != nil {
		t.Fatalf("touch gone source: %v", err)
	}

	storageFailStore := newTestBlobStore()
	storageFailStore.createErr = errors.New("boom")
	storageFailService, err := chatfile.New(storageFailStore)
	if err != nil {
		t.Fatalf("chatfile.New storage failure: %v", err)
	}
	storageFailFileEngine := NewRouter(http.NotFoundHandler(), Deps{ChatFiles: storageFailService})

	triggers := []struct {
		code   string
		engine *gin.Engine
		req    *http.Request
	}{
		{CodeNotFound, okEngine, httptest.NewRequest(http.MethodGet, "/api/does-not-exist", nil)},
		{CodeMethodNotAllowed, okEngine, httptest.NewRequest(http.MethodPost, "/api/bf/adblock/analyze", nil)},
		{CodeBadRequest, okEngine, httptest.NewRequest(http.MethodPost, "/api/bf/subscriptions", strings.NewReader("nope"))},
		{CodeAdBlockBadURL, okEngine, httptest.NewRequest(http.MethodGet, "/api/bf/adblock/analyze", nil)},
		{CodeAdBlockInvalidPlaylist, htmlEngine, analyze(html.URL)},
		{CodeAdBlockUnsupported, liveEngine, analyze(live.URL)},
		{CodeAdBlockUpstreamError, notFoundEngine, analyze(notFound.URL)},
		{CodeSubscriptionBadURL, okEngine, httptest.NewRequest(http.MethodPost, "/api/bf/subscriptions", strings.NewReader(`{"url":"ftp://x"}`))},
		{CodeSubscriptionDuplicate, okEngine, httptest.NewRequest(http.MethodPost, "/api/bf/subscriptions", strings.NewReader(`{"url":"https://example.com/detail"}`))},
		{CodeSubscriptionNotFound, okEngine, httptest.NewRequest(http.MethodDelete, "/api/bf/subscriptions/missing", nil)},
		{CodeSubscriptionUpstream, subscriptionUpstreamEngine, httptest.NewRequest(http.MethodPost, "/api/bf/subscriptions", strings.NewReader(`{"url":"https://example.com/new"}`))},
		{CodeSubscriptionInvalidPage, subscriptionInvalidEngine, httptest.NewRequest(http.MethodPost, "/api/bf/subscriptions", strings.NewReader(`{"url":"https://example.com/new"}`))},
		{CodeSubscriptionSaveFailed, subscriptionSaveEngine, httptest.NewRequest(http.MethodPost, "/api/bf/subscriptions/probe/save", nil)},
		{CodeTrackpadPermissionRequired, permissionEngine, httptest.NewRequest(http.MethodGet, "/api/trackpad/ws", nil)},
		{CodeFileBadRequest, badRequestFileEngine, postFile(badRequestFileEngine, `{"name":"a/b","size":1,"hash":"`+hashA+`"}`)},
		{CodeFileDiskFull, diskFullFileEngine, postFile(diskFullFileEngine, `{"name":"a.bin","size":2,"hash":"`+hashA+`"}`)},
		{CodeFileUploadNotFound, uploadNotFoundFileEngine, httptest.NewRequest(http.MethodGet, "/api/chat/files/not-a-valid-id", nil)},
		{CodeFileChunkSizeMismatch, chunkSizeFileEngine, httptest.NewRequest(http.MethodPut, "/api/chat/files/"+chunkSizeFile.ID+"/chunks/0", strings.NewReader("ab"))},
		{CodeFileIncomplete, incompleteFileEngine, httptest.NewRequest(http.MethodPost, "/api/chat/files/"+incompleteFile.ID+"/complete", nil)},
		{CodeFileHashMismatch, hashMismatchFileEngine, httptest.NewRequest(http.MethodPost, "/api/chat/files/"+hashMismatchFile.ID+"/complete", nil)},
		{CodeFileStorageFailed, storageFailFileEngine, postFile(storageFailFileEngine, `{"name":"a.bin","size":1,"hash":"`+hashA+`"}`)},
		{CodeFileNotFound, notFoundFileEngine, httptest.NewRequest(http.MethodGet, "/api/chat/files/"+notFoundFile.ID+"/content", nil)},
		{CodeFileGone, goneFileEngine, httptest.NewRequest(http.MethodGet, "/api/chat/files/"+goneFile.ID+"/content", nil)},
		{CodeFileRangeNotSatisfiable, rangeFileEngine, rangeRequest},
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
