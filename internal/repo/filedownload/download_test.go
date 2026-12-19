package filedownload

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseContentRange(t *testing.T) {
	start, total, err := parseContentRange("bytes 3-4/5")
	if err != nil || start != 3 || total != 5 {
		t.Fatalf("parse = (%d, %d, %v), want (3, 5, nil)", start, total, err)
	}
	start, total, err = parseContentRange("bytes */5")
	if err != nil || start != -1 || total != 5 {
		t.Fatalf("unsatisfied parse = (%d, %d, %v), want (-1, 5, nil)", start, total, err)
	}
	_, total, err = parseContentRange("bytes 0-0/*")
	if err != nil || total != -1 {
		t.Fatalf("unknown total = (%d, %v), want (-1, nil)", total, err)
	}
	for _, bad := range []string{"", "items 0-1/2", "bytes 0-1", "bytes x-1/2", "bytes 0-1/x", "bytes 0-1/-2"} {
		if _, _, err := parseContentRange(bad); err == nil {
			t.Errorf("parseContentRange(%q) returned no error", bad)
		}
	}
}

func TestSourceSendsRangeAndParsesHeaders(t *testing.T) {
	const content = "0123456789"
	var gotRange string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotRange = r.Header.Get("Range")
		if r.Method != http.MethodGet {
			t.Errorf("method = %s", r.Method)
		}
		if gotRange == "" {
			w.Header().Set("Content-Length", "10")
			_, _ = w.Write([]byte(content))
			return
		}
		if gotRange == "bytes=3-" {
			w.Header().Set("Content-Range", "bytes 3-9/10")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write([]byte(content[3:]))
			return
		}
		w.Header().Set("Content-Range", "bytes */3")
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		_, _ = w.Write([]byte(`{"error":{"code":"file_range_not_satisfiable"}}`))
	}))
	defer server.Close()
	source := NewSource()

	full, err := source.Get(context.Background(), server.URL+"/file", 0)
	if err != nil {
		t.Fatalf("Get full: %v", err)
	}
	if gotRange != "" || full.Status != 200 || full.Total != 10 {
		t.Fatalf("full = %+v (range %q)", full, gotRange)
	}
	body, err := io.ReadAll(full.Body)
	if err != nil {
		t.Fatalf("read full: %v", err)
	}
	if err := full.Body.Close(); err != nil {
		t.Fatalf("close full: %v", err)
	}
	if string(body) != content {
		t.Fatalf("full body = %q", body)
	}

	partial, err := source.Get(context.Background(), server.URL+"/file", 3)
	if err != nil {
		t.Fatalf("Get partial: %v", err)
	}
	if gotRange != "bytes=3-" || partial.Status != 206 || partial.Start != 3 || partial.Total != 10 {
		t.Fatalf("partial = %+v (range %q)", partial, gotRange)
	}
	body, err = io.ReadAll(partial.Body)
	if err != nil {
		t.Fatalf("read partial: %v", err)
	}
	if err := partial.Body.Close(); err != nil {
		t.Fatalf("close partial: %v", err)
	}
	if string(body) != content[3:] {
		t.Fatalf("partial body = %q", body)
	}

	unsatisfied, err := source.Get(context.Background(), server.URL+"/file", 10)
	if err != nil {
		t.Fatalf("Get unsatisfied: %v", err)
	}
	if unsatisfied.Status != 416 || unsatisfied.Total != 3 {
		t.Fatalf("unsatisfied = %+v", unsatisfied)
	}
	if err := unsatisfied.Body.Close(); err != nil {
		t.Fatalf("close unsatisfied: %v", err)
	}
}

func TestSinkPartLifecycleAndCommit(t *testing.T) {
	dir := t.TempDir()
	savePath := filepath.Join(dir, "out.bin")
	const sourceA = "http://example.test/a"
	sink := NewSink()
	if size, err := sink.PartSize(savePath, sourceA); err != nil || size != 0 {
		t.Fatalf("PartSize without part = (%d, %v)", size, err)
	}

	part, err := sink.OpenPart(savePath, sourceA, false)
	if err != nil {
		t.Fatalf("OpenPart: %v", err)
	}
	if _, err := part.Write([]byte("hel")); err != nil {
		t.Fatalf("Write: %v", err)
	}
	if err := part.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if size, err := sink.PartSize(savePath, sourceA); err != nil || size != 3 {
		t.Fatalf("PartSize = (%d, %v), want 3", size, err)
	}

	// Abandoned parts stay on disk; resuming appends.
	part, err = sink.OpenPart(savePath, sourceA, true)
	if err != nil {
		t.Fatalf("OpenPart append: %v", err)
	}
	if _, err := part.Write([]byte("lo")); err != nil {
		t.Fatalf("Write append: %v", err)
	}
	if err := part.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	content, err := os.ReadFile(savePath)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(content) != "hello" {
		t.Fatalf("final content = %q", content)
	}
	if _, err := os.Stat(partPath(savePath)); !os.IsNotExist(err) {
		t.Fatalf("part file still exists: %v", err)
	}
	if _, err := os.Stat(metaPath(savePath)); !os.IsNotExist(err) {
		t.Fatalf("meta file still exists: %v", err)
	}

	// A fresh download with appendMode false truncates an old part.
	part, err = sink.OpenPart(savePath, sourceA, false)
	if err != nil {
		t.Fatalf("OpenPart truncate: %v", err)
	}
	if _, err := part.Write([]byte("xy")); err != nil {
		t.Fatalf("Write truncated: %v", err)
	}
	if err := part.Commit(); err != nil {
		t.Fatalf("Commit overwrite: %v", err)
	}
	content, err = os.ReadFile(savePath)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(content) != "xy" {
		t.Fatalf("overwritten content = %q", content)
	}

	// Committing over an existing destination replaces it (Windows needs the
	// remove first).
	if err := os.WriteFile(partPath(savePath), []byte("new"), 0o644); err != nil {
		t.Fatalf("WriteFile part: %v", err)
	}
	if err := os.WriteFile(metaPath(savePath), []byte(sourceA), 0o600); err != nil {
		t.Fatalf("WriteFile meta: %v", err)
	}
	part, err = sink.OpenPart(savePath, sourceA, true)
	if err != nil {
		t.Fatalf("OpenPart existing final: %v", err)
	}
	if err := part.Commit(); err != nil {
		t.Fatalf("Commit existing final: %v", err)
	}
	content, err = os.ReadFile(savePath)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(content) != "new" {
		t.Fatalf("content = %q", content)
	}
}

func TestSinkRejectsPartFromAnotherSource(t *testing.T) {
	dir := t.TempDir()
	savePath := filepath.Join(dir, "out.bin")
	const sourceA = "http://example.test/a"
	const sourceB = "http://example.test/b"
	sink := NewSink()

	part, err := sink.OpenPart(savePath, sourceA, false)
	if err != nil {
		t.Fatalf("OpenPart: %v", err)
	}
	if _, err := part.Write([]byte("AAAA")); err != nil {
		t.Fatalf("Write: %v", err)
	}
	if err := part.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if size, err := sink.PartSize(savePath, sourceA); err != nil || size != 4 {
		t.Fatalf("PartSize for source A = (%d, %v), want 4", size, err)
	}
	if size, err := sink.PartSize(savePath, sourceB); err != nil || size != 0 {
		t.Fatalf("PartSize for source B = (%d, %v), want 0", size, err)
	}
	if _, err := sink.OpenPart(savePath, sourceB, true); err == nil {
		t.Fatal("appending a part from another source succeeded")
	}

	// A fresh download for B truncates A's part and writes its own metadata.
	part, err = sink.OpenPart(savePath, sourceB, false)
	if err != nil {
		t.Fatalf("OpenPart B: %v", err)
	}
	if _, err := part.Write([]byte("BBBB")); err != nil {
		t.Fatalf("Write B: %v", err)
	}
	if err := part.Commit(); err != nil {
		t.Fatalf("Commit B: %v", err)
	}
	content, err := os.ReadFile(savePath)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(content) != "BBBB" {
		t.Fatalf("content = %q, want BBBB", content)
	}

	// A part without metadata is never trusted.
	if err := os.WriteFile(partPath(savePath), []byte("ok"), 0o644); err != nil {
		t.Fatalf("WriteFile part: %v", err)
	}
	if size, err := sink.PartSize(savePath, sourceA); err != nil || size != 0 {
		t.Fatalf("PartSize without meta = (%d, %v), want 0", size, err)
	}
}

func TestSourceDerivesTotalWhenRangeTotalIsWildcard(t *testing.T) {
	body := strings.Repeat("a", 100)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Range", "bytes 100-199/*")
		w.Header().Set("Content-Length", "100")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()

	resp, err := NewSource().Get(context.Background(), server.URL, 100)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	defer func() {
		if err := resp.Body.Close(); err != nil {
			t.Fatalf("Close: %v", err)
		}
	}()
	if resp.Status != http.StatusPartialContent || resp.Start != 100 || resp.Total != 200 {
		t.Fatalf("response = %+v, want status 206 start 100 total 200", resp)
	}
}

func TestSourceClientHasNoTotalTimeout(t *testing.T) {
	source := NewSource()
	if source.client.Timeout != 0 {
		t.Fatalf("client timeout = %v, want 0 (no total timeout)", source.client.Timeout)
	}
	transport, ok := source.client.Transport.(*http.Transport)
	if !ok {
		t.Fatal("source transport is not *http.Transport")
	}
	if transport.ResponseHeaderTimeout == 0 {
		t.Fatal("response header timeout is zero")
	}
}
