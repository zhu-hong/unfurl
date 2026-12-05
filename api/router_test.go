package api

import (
	"net/http"
	"net/http/httptest"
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
