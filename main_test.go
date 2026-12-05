package main

import (
	"context"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"local/unfurl/api"
	"local/unfurl/internal/platform/player"
	"local/unfurl/internal/repo/memsession"
	"local/unfurl/internal/repo/remoteplaylist"
	"local/unfurl/internal/server"
	"local/unfurl/internal/usecase/hlsfilter"
)

// TestHTTPServiceServesFrontendAtRoot exercises the real composition: the same
// asset handler Wails gives the native window answers the service port root.
func TestHTTPServiceServesFrontendAtRoot(t *testing.T) {
	srv := server.New("127.0.0.1:0", api.NewRouter(application.AssetFileServerFS(assets), api.Deps{HLS: newTestHLSService()}))
	if err := srv.Start(); err != nil {
		t.Fatalf("Start: %v", err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	})

	get := func(path string) (int, string) {
		t.Helper()
		resp, err := http.Get("http://" + srv.Addr() + path)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		return resp.StatusCode, string(body)
	}

	status, body := get("/")
	if status != http.StatusOK {
		t.Fatalf("GET / status = %d, want %d", status, http.StatusOK)
	}
	if !strings.Contains(body, `id="root"`) {
		t.Fatal("GET / did not return the app shell")
	}

	// The bundle referenced by the shell has to load through the same port.
	script := regexp.MustCompile(`src="\.(/assets/[^"]+\.js)"`).FindStringSubmatch(body)
	if script == nil {
		t.Fatal("index.html references no frontend bundle")
	}
	if status, _ := get(script[1]); status != http.StatusOK {
		t.Fatalf("GET %s status = %d, want %d", script[1], status, http.StatusOK)
	}

	// API routes keep their own behaviour; unknown paths are not the app shell.
	if status, _ := get("/healthz"); status != http.StatusOK {
		t.Fatalf("GET /healthz status = %d, want %d", status, http.StatusOK)
	}
	if status, _ := get("/does-not-exist"); status != http.StatusNotFound {
		t.Fatalf("GET /does-not-exist status = %d, want %d", status, http.StatusNotFound)
	}
}

// newTestHLSService builds the filter with real dependencies. The player is the
// platform launcher; the test never calls it.
func newTestHLSService() *hlsfilter.Service {
	return hlsfilter.New(
		remoteplaylist.New(remoteplaylist.NewClient(15*time.Second)),
		memsession.New(6*time.Hour, time.Now),
		player.New(),
		"http://127.0.0.1:12138",
		time.Now,
	)
}
