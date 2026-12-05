package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRouterHealthz(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
	}
	if body := rec.Body.String(); body != "" {
		t.Fatalf("body = %q, want empty", body)
	}
}

func TestRouterUnknownRouteReturns404(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/does-not-exist", nil)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
}

// TestRouterRootServesWeb proves the frontend handler owns the root path: it is
// the URL a browser opens against the service port.
func TestRouterRootServesWeb(t *testing.T) {
	const page = "<!doctype html><div id=\"root\"></div>"
	web := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			t.Errorf("web handler got %q, want /", r.URL.Path)
		}
		_, _ = w.Write([]byte(page))
	})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)

	NewRouter(web, Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
	}
	if body := rec.Body.String(); body != page {
		t.Fatalf("body = %q, want %q", body, page)
	}
}

// TestRouterAPIBeatsWeb guards the routing precedence: a registered API route
// must never fall through to the frontend handler.
func TestRouterAPIBeatsWeb(t *testing.T) {
	web := http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("web handler served an API route")
	})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)

	NewRouter(web, Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
	}
}

// TestRouterModeFollowsBuildTag guards the link between the production build
// tag and Gin's release mode: packaged builds must not print debug output,
// while development builds keep it.
func TestRouterModeFollowsBuildTag(t *testing.T) {
	NewRouter(http.NotFoundHandler(), Deps{})

	if gin.Mode() != ginMode {
		t.Fatalf("gin mode = %q, want %q", gin.Mode(), ginMode)
	}
}

func TestRouterAPIUnknownPathReturnsJSON404(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/does-not-exist", nil)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
	if got := decodeError(t, rec).Code; got != CodeNotFound {
		t.Fatalf("code = %q, want %q", got, CodeNotFound)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("allow-origin = %q, want *", got)
	}
}

func TestRouterMethodNotAllowedReturnsJSON405(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/bf/adblock/analyze", nil)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusMethodNotAllowed)
	}
	if got := decodeError(t, rec).Code; got != CodeMethodNotAllowed {
		t.Fatalf("code = %q, want %q", got, CodeMethodNotAllowed)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("allow-origin = %q, want *", got)
	}
}

// Preflights must be answered before gin's method routing, or enabling 405
// turns them into 405 and the cross-origin JSON POST never leaves the browser.
func TestRouterOptionsPreflightIs204(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodOptions, "/api/bf/adblock/open", nil)
	req.Header.Set("Origin", "wails://wails")
	req.Header.Set("Access-Control-Request-Method", http.MethodPost)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("allow-origin = %q, want *", got)
	}
}

// 预检必须放行订阅用到的写方法，否则 Wails 窗口和 Vite 页面里的改名、删除
// 会在浏览器层被拦下。
func TestRouterOptionsPreflightAllowsWriteMethods(t *testing.T) {
	for _, method := range []string{http.MethodPost, http.MethodPatch, http.MethodDelete} {
		t.Run(method, func(t *testing.T) {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodOptions, "/api/bf/subscriptions/probe", nil)
			req.Header.Set("Origin", "wails://wails")
			req.Header.Set("Access-Control-Request-Method", method)

			NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

			if rec.Code != http.StatusNoContent {
				t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
			}
			allowed := rec.Header().Get("Access-Control-Allow-Methods")
			if !strings.Contains(allowed, method) {
				t.Fatalf("allow-methods = %q, does not contain %s", allowed, method)
			}
		})
	}
}
