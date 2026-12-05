package remoteplaylist_test

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"local/unfurl/internal/repo/remoteplaylist"
)

func TestFetchSendsBrowserHeadersAndReturnsFinalURL(t *testing.T) {
	var userAgent, referer string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		userAgent = r.Header.Get("User-Agent")
		referer = r.Header.Get("Referer")
		_, _ = w.Write([]byte("#EXTM3U\n"))
	}))
	defer server.Close()

	body, final, err := remoteplaylist.New(server.Client()).Fetch(context.Background(), server.URL+"/v/index.m3u8")
	if err != nil {
		t.Fatalf("Fetch: %v", err)
	}
	if string(body) != "#EXTM3U\n" {
		t.Fatalf("body = %q", body)
	}
	if final.String() != server.URL+"/v/index.m3u8" {
		t.Fatalf("final = %q", final)
	}
	if userAgent == "" {
		t.Fatal("no user agent sent")
	}
	if referer != server.URL+"/" {
		t.Fatalf("referer = %q, want %q", referer, server.URL+"/")
	}
}

func TestFetchRejectsOversizedBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(bytes.Repeat([]byte("a"), 5<<20))
	}))
	defer server.Close()

	if _, _, err := remoteplaylist.New(server.Client()).Fetch(context.Background(), server.URL+"/index.m3u8"); err == nil {
		t.Fatal("oversized body accepted")
	}
}

func TestFetchReportsUpstreamStatus(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "gone", http.StatusNotFound)
	}))
	defer server.Close()

	if _, _, err := remoteplaylist.New(server.Client()).Fetch(context.Background(), server.URL+"/index.m3u8"); err == nil {
		t.Fatal("404 accepted")
	}
}

func TestNewClientStopsAfterTooManyRedirects(t *testing.T) {
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, server.URL+"/next", http.StatusFound)
	}))
	defer server.Close()

	client := remoteplaylist.NewClient(time.Second)
	if _, _, err := remoteplaylist.New(client).Fetch(context.Background(), server.URL); err == nil {
		t.Fatal("endless redirect accepted")
	}
}
