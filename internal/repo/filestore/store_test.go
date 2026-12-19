package filestore

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	testUploadID = "0123456789abcdef0123456789abcdef"
	testHashA    = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	testHashB    = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

func readAll(t *testing.T, reader io.ReadCloser) string {
	t.Helper()
	data, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("ReadAll: %v", err)
	}
	if err := reader.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	return string(data)
}

func TestUploadStagingLifecycle(t *testing.T) {
	store, err := NewInstance(t.TempDir())
	if err != nil {
		t.Fatalf("NewInstance: %v", err)
	}
	if err := store.CreateUpload(testUploadID); err != nil {
		t.Fatalf("CreateUpload: %v", err)
	}
	if err := store.CreateUpload(testUploadID); err == nil {
		t.Fatal("duplicate CreateUpload succeeded")
	}
	if err := store.WriteUploadAt(testUploadID, 0, []byte("hello")); err != nil {
		t.Fatalf("WriteUploadAt 0: %v", err)
	}
	// Out-of-order writes are allowed; WriteAt fills the gap sparsely.
	if err := store.WriteUploadAt(testUploadID, 10, []byte("world")); err != nil {
		t.Fatalf("WriteUploadAt 10: %v", err)
	}
	if err := store.WriteUploadAt(testUploadID, 0, []byte("HELLO")); err != nil {
		t.Fatalf("WriteUploadAt overwrite: %v", err)
	}
	size, err := store.UploadSize(testUploadID)
	if err != nil || size != 15 {
		t.Fatalf("UploadSize = (%d, %v), want 15", size, err)
	}
	reader, err := store.OpenUpload(testUploadID)
	if err != nil {
		t.Fatalf("OpenUpload: %v", err)
	}
	content := readAll(t, reader)
	if content[:5] != "HELLO" || content[10:] != "world" {
		t.Fatalf("content = %q", content)
	}

	if err := store.DeleteUpload(testUploadID); err != nil {
		t.Fatalf("DeleteUpload: %v", err)
	}
	if err := store.DeleteUpload(testUploadID); err != nil {
		t.Fatalf("DeleteUpload twice: %v", err)
	}
	if _, err := store.UploadSize(testUploadID); !os.IsNotExist(err) {
		t.Fatalf("UploadSize after delete = %v, want not exist", err)
	}
	if err := store.WriteUploadAt(testUploadID, -1, []byte("x")); err == nil {
		t.Fatal("negative offset accepted")
	}
}

func TestPromoteUploadPersistsBlob(t *testing.T) {
	root := t.TempDir()
	store, err := NewInstance(root)
	if err != nil {
		t.Fatalf("NewInstance: %v", err)
	}
	if err := store.CreateUpload(testUploadID); err != nil {
		t.Fatalf("CreateUpload: %v", err)
	}
	if err := store.WriteUploadAt(testUploadID, 0, []byte("persisted")); err != nil {
		t.Fatalf("WriteUploadAt: %v", err)
	}
	created, err := store.PromoteUpload(testUploadID, testHashA)
	if err != nil || !created {
		t.Fatalf("PromoteUpload = (%v, %v), want (true, nil)", created, err)
	}
	if _, err := store.UploadSize(testUploadID); !os.IsNotExist(err) {
		t.Fatalf("staging file still exists: %v", err)
	}
	size, exists, err := store.BlobSize(testHashA)
	if err != nil || !exists || size != 9 {
		t.Fatalf("BlobSize = (%d, %v, %v), want (9, true, nil)", size, exists, err)
	}
	blob, err := store.OpenBlob(testHashA)
	if err != nil {
		t.Fatalf("OpenBlob: %v", err)
	}
	if got := readAll(t, blob); got != "persisted" {
		t.Fatalf("blob content = %q", got)
	}
	if _, exists, err := store.BlobSize(testHashB); err != nil || exists {
		t.Fatalf("BlobSize missing = (%v, %v), want false", exists, err)
	}

	// Promoting the same content again discards the duplicate staging file.
	if err := store.CreateUpload(testUploadID); err != nil {
		t.Fatalf("second CreateUpload: %v", err)
	}
	if err := store.WriteUploadAt(testUploadID, 0, []byte("persisted")); err != nil {
		t.Fatalf("second WriteUploadAt: %v", err)
	}
	created, err = store.PromoteUpload(testUploadID, testHashA)
	if err != nil || created {
		t.Fatalf("duplicate PromoteUpload = (%v, %v), want (false, nil)", created, err)
	}
	if _, err := store.UploadSize(testUploadID); !os.IsNotExist(err) {
		t.Fatalf("duplicate staging file still exists: %v", err)
	}

	// A blob whose size differs from the upload is treated as corruption.
	if err := store.CreateUpload(testUploadID); err != nil {
		t.Fatalf("third CreateUpload: %v", err)
	}
	if err := store.WriteUploadAt(testUploadID, 0, []byte("short")); err != nil {
		t.Fatalf("third WriteUploadAt: %v", err)
	}
	if _, err := store.PromoteUpload(testUploadID, testHashA); err == nil {
		t.Fatal("PromoteUpload accepted a size mismatch")
	}

	usage, err := store.BlobUsage()
	if err != nil || usage != 9 {
		t.Fatalf("BlobUsage = (%d, %v), want 9", usage, err)
	}
	if err := store.RemoveInstance(); err != nil {
		t.Fatalf("RemoveInstance: %v", err)
	}

	// A new process instance sees the completed blob without any staging data.
	next, err := NewInstance(root)
	if err != nil {
		t.Fatalf("second NewInstance: %v", err)
	}
	if size, exists, err := next.BlobSize(testHashA); err != nil || !exists || size != 9 {
		t.Fatalf("persisted BlobSize = (%d, %v, %v)", size, exists, err)
	}
	if usage, err := next.BlobUsage(); err != nil || usage != 9 {
		t.Fatalf("persisted BlobUsage = (%d, %v)", usage, err)
	}
}

func TestStorePathAndFreeSpace(t *testing.T) {
	store, err := NewInstance(t.TempDir())
	if err != nil {
		t.Fatalf("NewInstance: %v", err)
	}
	path := filepath.Join(t.TempDir(), "source.txt")
	if err := os.WriteFile(path, []byte("source"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	size, _, regular, err := store.StatPath(path)
	if err != nil || size != 6 || !regular {
		t.Fatalf("StatPath = (%d, %v, %v)", size, regular, err)
	}
	reader, err := store.OpenPath(path)
	if err != nil {
		t.Fatalf("OpenPath: %v", err)
	}
	if got := readAll(t, reader); got != "source" {
		t.Fatalf("OpenPath content = %q", got)
	}
	if _, _, _, err := store.StatPath(filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Fatal("StatPath on missing file returned no error")
	}
	if _, err := store.FreeSpace(); err != nil {
		t.Fatalf("FreeSpace: %v", err)
	}
}

func TestRemoveOtherInstancesKeepsBlobs(t *testing.T) {
	root := t.TempDir()
	first, err := NewInstance(root)
	if err != nil {
		t.Fatalf("first NewInstance: %v", err)
	}
	second, err := NewInstance(root)
	if err != nil {
		t.Fatalf("second NewInstance: %v", err)
	}
	if first.instanceID == second.instanceID {
		t.Fatal("two instances share an id")
	}
	if err := first.CreateUpload(testUploadID); err != nil {
		t.Fatalf("first CreateUpload: %v", err)
	}
	if err := first.WriteUploadAt(testUploadID, 0, []byte("blob")); err != nil {
		t.Fatalf("first WriteUploadAt: %v", err)
	}
	if _, err := first.PromoteUpload(testUploadID, testHashA); err != nil {
		t.Fatalf("first PromoteUpload: %v", err)
	}
	if err := first.CreateUpload(testUploadID); err != nil {
		t.Fatalf("first staging CreateUpload: %v", err)
	}

	// Legacy instance directories directly under root are stale upload data.
	legacy := filepath.Join(root, strings.Repeat("a", 32))
	if err := os.MkdirAll(legacy, 0o700); err != nil {
		t.Fatalf("MkdirAll legacy: %v", err)
	}
	foreign := filepath.Join(root, "notes.txt")
	if err := os.WriteFile(foreign, []byte("keep"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	if err := second.RemoveOtherInstances(); err != nil {
		t.Fatalf("RemoveOtherInstances: %v", err)
	}
	if _, err := os.Stat(first.dir); !os.IsNotExist(err) {
		t.Fatalf("first staging dir still exists: %v", err)
	}
	if _, err := os.Stat(second.dir); err != nil {
		t.Fatalf("second staging dir was removed: %v", err)
	}
	if _, err := os.Stat(legacy); !os.IsNotExist(err) {
		t.Fatalf("legacy instance dir still exists: %v", err)
	}
	if _, err := os.Stat(foreign); err != nil {
		t.Fatalf("foreign file was removed: %v", err)
	}
	if _, exists, err := second.BlobSize(testHashA); err != nil || !exists {
		t.Fatalf("persistent blob was removed: (%v, %v)", exists, err)
	}

	if err := second.RemoveInstance(); err != nil {
		t.Fatalf("RemoveInstance: %v", err)
	}
	if err := second.RemoveInstance(); err != nil {
		t.Fatalf("RemoveInstance twice: %v", err)
	}
	if _, err := os.Stat(second.dir); !os.IsNotExist(err) {
		t.Fatalf("second staging dir still exists: %v", err)
	}
}
