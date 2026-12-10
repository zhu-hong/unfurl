package chatfiles

import (
	"os"
	"strings"
	"testing"
)

func TestSaveAndGet(t *testing.T) {
	store, err := NewTemp()
	if err != nil {
		t.Fatalf("new store: %v", err)
	}
	defer store.Close()

	file, err := store.Save("截图.png", "image/png", strings.NewReader("hello"))
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	if file.ID == "" {
		t.Fatal("saved file has no id")
	}
	if file.Size != 5 {
		t.Fatalf("size = %d, want 5", file.Size)
	}
	if file.Name != "截图.png" || file.Mime != "image/png" {
		t.Fatalf("metadata = %+v", file)
	}

	data, err := os.ReadFile(file.Path)
	if err != nil {
		t.Fatalf("read saved file: %v", err)
	}
	if string(data) != "hello" {
		t.Fatalf("content = %q", data)
	}

	got, ok := store.Get(file.ID)
	if !ok || got != file {
		t.Fatalf("Get(%q) = %+v, %v", file.ID, got, ok)
	}
}

func TestGetUnknownID(t *testing.T) {
	store, err := NewTemp()
	if err != nil {
		t.Fatalf("new store: %v", err)
	}
	defer store.Close()

	if _, ok := store.Get("missing"); ok {
		t.Fatal("unknown id returned a file")
	}
}

func TestCloseRemovesDirectory(t *testing.T) {
	store, err := NewTemp()
	if err != nil {
		t.Fatalf("new store: %v", err)
	}

	file, err := store.Save("a.txt", "text/plain", strings.NewReader("a"))
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	if err := store.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}

	if _, err := os.Stat(file.Path); !os.IsNotExist(err) {
		t.Fatalf("file still exists after Close: %v", err)
	}
	if _, ok := store.Get(file.ID); ok {
		t.Fatal("file still known after Close")
	}
}

func TestPutKeepsGivenID(t *testing.T) {
	store, err := NewTemp()
	if err != nil {
		t.Fatalf("new store: %v", err)
	}
	defer store.Close()

	if _, err := store.Put("probe-file", "probe.txt", "text/plain", []byte("probe")); err != nil {
		t.Fatalf("put: %v", err)
	}
	file, ok := store.Get("probe-file")
	if !ok {
		t.Fatal("Put did not keep the id")
	}
	if file.Size != 5 {
		t.Fatalf("size = %d, want 5", file.Size)
	}
}
