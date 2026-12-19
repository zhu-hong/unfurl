package chatfile

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	domain "local/unfurl/internal/domain/chatfile"
)

// memStore is an in-memory BlobStore for usecase tests.
type memStore struct {
	uploads    map[string][]byte
	blobs      map[string][]byte
	free       int64
	freeErr    error
	createErr  error
	writeErr   error
	promoteErr error
}

func newMemStore() *memStore {
	return &memStore{
		uploads: make(map[string][]byte),
		blobs:   make(map[string][]byte),
		free:    1 << 40,
	}
}

func (m *memStore) CreateUpload(id string) error {
	if m.createErr != nil {
		return m.createErr
	}
	m.uploads[id] = []byte{}
	return nil
}

func (m *memStore) WriteUploadAt(id string, offset int64, p []byte) error {
	if m.writeErr != nil {
		return m.writeErr
	}
	data, ok := m.uploads[id]
	if !ok {
		return os.ErrNotExist
	}
	need := int(offset) + len(p)
	if need > len(data) {
		grown := make([]byte, need)
		copy(grown, data)
		data = grown
	}
	copy(data[offset:], p)
	m.uploads[id] = data
	return nil
}

func (m *memStore) UploadSize(id string) (int64, error) {
	data, ok := m.uploads[id]
	if !ok {
		return 0, os.ErrNotExist
	}
	return int64(len(data)), nil
}

type readSeekCloser struct {
	*bytes.Reader
}

func (readSeekCloser) Close() error { return nil }

func (m *memStore) OpenUpload(id string) (io.ReadSeekCloser, error) {
	data, ok := m.uploads[id]
	if !ok {
		return nil, os.ErrNotExist
	}
	return readSeekCloser{bytes.NewReader(data)}, nil
}

func (m *memStore) PromoteUpload(uploadID, hash string) (bool, error) {
	if m.promoteErr != nil {
		return false, m.promoteErr
	}
	data, ok := m.uploads[uploadID]
	if !ok {
		return false, os.ErrNotExist
	}
	if existing, ok := m.blobs[hash]; ok {
		if len(existing) != len(data) {
			return false, errors.New("blob size mismatch")
		}
		delete(m.uploads, uploadID)
		return false, nil
	}
	m.blobs[hash] = append([]byte(nil), data...)
	delete(m.uploads, uploadID)
	return true, nil
}

func (m *memStore) DeleteUpload(id string) error {
	delete(m.uploads, id)
	return nil
}

func (m *memStore) BlobSize(hash string) (int64, bool, error) {
	data, ok := m.blobs[hash]
	if !ok {
		return 0, false, nil
	}
	return int64(len(data)), true, nil
}

func (m *memStore) OpenBlob(hash string) (io.ReadSeekCloser, error) {
	data, ok := m.blobs[hash]
	if !ok {
		return nil, os.ErrNotExist
	}
	return readSeekCloser{bytes.NewReader(data)}, nil
}

func (m *memStore) BlobUsage() (int64, error) {
	var total int64
	for _, data := range m.blobs {
		total += int64(len(data))
	}
	return total, nil
}

func (m *memStore) ClearBlobs() (int64, error) {
	var freed int64
	for hash, data := range m.blobs {
		freed += int64(len(data))
		delete(m.blobs, hash)
	}
	return freed, nil
}

func (m *memStore) StatPath(path string) (int64, time.Time, bool, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, time.Time{}, false, err
	}
	return info.Size(), info.ModTime(), info.Mode().IsRegular(), nil
}

func (m *memStore) OpenPath(path string) (io.ReadSeekCloser, error) {
	return os.Open(path)
}

func (m *memStore) FreeSpace() (int64, error) {
	return m.free, m.freeErr
}

func newService(t *testing.T, store BlobStore) *Service {
	t.Helper()
	service, err := New(store)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	return service
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func readFile(t *testing.T, service *Service, id string) string {
	t.Helper()
	opened, err := service.Open(id)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	data, err := io.ReadAll(opened.Reader)
	if err != nil {
		t.Fatalf("ReadAll: %v", err)
	}
	if err := opened.Reader.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	return string(data)
}

func TestUploadFlow(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	content := []byte("0123456789")
	hash := sha256Hex(content)

	status, err := service.Create(" 截图.png ", 10, "image/png", hash)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if !domain.ValidID(status.ID) {
		t.Fatalf("id = %q", status.ID)
	}
	if status.Name != "截图.png" || status.Size != 10 || status.State != StateUploading || status.Hash != hash {
		t.Fatalf("status = %+v", status)
	}
	if status.Chunks != 1 || status.ChunkSize != ChunkSize || len(status.ReceivedChunks) != 0 {
		t.Fatalf("chunk fields = %+v", status)
	}

	written, err := service.WriteChunk(status.ID, 0, content)
	if err != nil {
		t.Fatalf("WriteChunk: %v", err)
	}
	if len(written.ReceivedChunks) != 1 || written.ReceivedChunks[0] != 0 {
		t.Fatalf("received after write = %v", written.ReceivedChunks)
	}
	// A repeated chunk is a no-op; its bytes are not written again.
	dup, err := service.WriteChunk(status.ID, 0, []byte("XXXXXXXXXX"))
	if err != nil {
		t.Fatalf("duplicate WriteChunk: %v", err)
	}
	if len(dup.ReceivedChunks) != 1 {
		t.Fatalf("received after duplicate = %v", dup.ReceivedChunks)
	}
	if got := string(store.uploads[sessionIDFor(t, service, status.ID)]); got != string(content) {
		t.Fatalf("staging content = %q, want %q", got, content)
	}

	file, err := service.Complete(status.ID)
	if err != nil {
		t.Fatalf("Complete: %v", err)
	}
	if file.State != StateReady || file.ModTime.IsZero() || file.Hash != hash {
		t.Fatalf("completed file = %+v", file)
	}
	if again, err := service.Complete(status.ID); err != nil || again.ID != file.ID {
		t.Fatalf("idempotent Complete = (%+v, %v)", again, err)
	}
	if got := readFile(t, service, status.ID); got != string(content) {
		t.Fatalf("content = %q", got)
	}
	ready, err := service.Status(status.ID)
	if err != nil || ready.State != StateReady || len(ready.ReceivedChunks) != 1 {
		t.Fatalf("ready status = (%+v, %v)", ready, err)
	}
	if _, err := service.WriteChunk(status.ID, 0, []byte("whatever")); err != nil {
		t.Fatalf("write to ready file should be an idempotent no-op: %v", err)
	}
	if _, err := service.ReadyFile(status.ID); err != nil {
		t.Fatalf("ReadyFile: %v", err)
	}

	// Removing the record leaves the persistent blob for future instant shares.
	if err := service.Cancel(status.ID); err != nil {
		t.Fatalf("Cancel: %v", err)
	}
	if _, err := service.ReadyFile(status.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("ReadyFile after cancel = %v, want ErrNotFound", err)
	}
	if got := string(store.blobs[hash]); got != string(content) {
		t.Fatalf("persistent blob = %q", got)
	}
}

// sessionIDFor finds the staging upload for a record in tests that need to
// inspect raw bytes. It relies on the test being in the same package.
func sessionIDFor(t *testing.T, service *Service, recordID string) string {
	t.Helper()
	service.mu.Lock()
	defer service.mu.Unlock()
	rec, ok := service.records[recordID]
	if !ok || rec.session == nil {
		t.Fatalf("record %s has no upload session", recordID)
	}
	return rec.session.ID
}

func TestUploadChunkOrderingAndValidation(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	first := bytes.Repeat([]byte{'a'}, int(ChunkSize))
	last := []byte("12345")
	content := append(append([]byte(nil), first...), last...)
	hash := sha256Hex(content)
	status, err := service.Create("big.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if status.Chunks != 2 || status.Mime != domain.DefaultMime {
		t.Fatalf("status = %+v", status)
	}
	id := status.ID

	if _, err := service.WriteChunk(id, -1, last); !errors.Is(err, ErrBadRequest) {
		t.Fatalf("negative index = %v, want ErrBadRequest", err)
	}
	if _, err := service.WriteChunk(id, 2, last); !errors.Is(err, ErrBadRequest) {
		t.Fatalf("index past end = %v, want ErrBadRequest", err)
	}
	if _, err := service.Complete(id); !errors.Is(err, ErrIncomplete) {
		t.Fatalf("incomplete Complete = %v, want ErrIncomplete", err)
	}

	// The last chunk may be written before the first one in concurrent uploads.
	written, err := service.WriteChunk(id, 1, last)
	if err != nil {
		t.Fatalf("WriteChunk last first: %v", err)
	}
	if len(written.ReceivedChunks) != 1 || written.ReceivedChunks[0] != 1 {
		t.Fatalf("received chunks = %v, want [1]", written.ReceivedChunks)
	}
	if _, err := service.WriteChunk(id, 0, first[:10]); !errors.Is(err, ErrChunkSize) {
		t.Fatalf("short first chunk = %v, want ErrChunkSize", err)
	}
	if _, err := service.WriteChunk(id, 0, first); err != nil {
		t.Fatalf("first chunk: %v", err)
	}
	current, err := service.Status(id)
	if err != nil {
		t.Fatalf("Status: %v", err)
	}
	if len(current.ReceivedChunks) != 2 || current.ReceivedChunks[0] != 0 || current.ReceivedChunks[1] != 1 {
		t.Fatalf("received chunks = %v, want [0 1]", current.ReceivedChunks)
	}
	if file, err := service.Complete(id); err != nil || file.State != StateReady {
		t.Fatalf("Complete = (%+v, %v)", file, err)
	}
	if got := readFile(t, service, id); got != string(content) {
		t.Fatalf("content length = %d, want %d", len(got), len(content))
	}
}

func TestConcurrentChunkWrites(t *testing.T) {
	service := newService(t, newMemStore())
	first := bytes.Repeat([]byte{'a'}, int(ChunkSize))
	last := []byte("tail")
	content := append(append([]byte(nil), first...), last...)
	status, err := service.Create("concurrent.bin", int64(len(content)), "", sha256Hex(content))
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	chunks := [][]byte{first, last}
	var wg sync.WaitGroup
	errs := make(chan error, len(chunks))
	for index := range chunks {
		wg.Add(1)
		go func(index int) {
			defer wg.Done()
			_, err := service.WriteChunk(status.ID, int64(index), chunks[index])
			errs <- err
		}(index)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent WriteChunk: %v", err)
		}
	}
	if _, err := service.Complete(status.ID); err != nil {
		t.Fatalf("Complete: %v", err)
	}
	if got := readFile(t, service, status.ID); got != string(content) {
		t.Fatalf("content mismatch")
	}
}

func TestWriteFailureKeepsChunkMissing(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	content := []byte("abc")
	status, err := service.Create("a.bin", 3, "", sha256Hex(content))
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	store.writeErr = errors.New("disk full")
	if _, err := service.WriteChunk(status.ID, 0, content); !errors.Is(err, ErrStorage) {
		t.Fatalf("WriteChunk = %v, want ErrStorage", err)
	}
	store.writeErr = nil
	current, err := service.Status(status.ID)
	if err != nil || len(current.ReceivedChunks) != 0 {
		t.Fatalf("Status after failed write = (%+v, %v)", current, err)
	}
	if _, err := service.WriteChunk(status.ID, 0, content); err != nil {
		t.Fatalf("retry WriteChunk: %v", err)
	}
	if _, err := service.Complete(status.ID); err != nil {
		t.Fatalf("Complete after retry: %v", err)
	}
}

func TestZeroByteUpload(t *testing.T) {
	service := newService(t, newMemStore())
	status, err := service.Create("empty.txt", 0, "", sha256Hex(nil))
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if status.Chunks != 0 || status.ChunkSize != ChunkSize {
		t.Fatalf("status = %+v", status)
	}
	if _, err := service.WriteChunk(status.ID, 0, []byte{}); !errors.Is(err, ErrBadRequest) {
		t.Fatalf("WriteChunk on empty file = %v, want ErrBadRequest", err)
	}
	if _, err := service.Complete(status.ID); err != nil {
		t.Fatalf("Complete empty file: %v", err)
	}
	if got := readFile(t, service, status.ID); got != "" {
		t.Fatalf("empty file content = %q", got)
	}
}

func TestHashMismatchRejected(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	content := []byte("actual content")
	status, err := service.Create("a.bin", int64(len(content)), "", sha256Hex([]byte("other content")))
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := service.WriteChunk(status.ID, 0, content); err != nil {
		t.Fatalf("WriteChunk: %v", err)
	}
	if _, err := service.Complete(status.ID); !errors.Is(err, ErrHashMismatch) {
		t.Fatalf("Complete = %v, want ErrHashMismatch", err)
	}
	if len(store.blobs) != 0 {
		t.Fatalf("mismatched content was promoted: %v", store.blobs)
	}
	current, err := service.Status(status.ID)
	if err != nil || current.State != StateUploading {
		t.Fatalf("status after mismatch = (%+v, %v)", current, err)
	}
	if err := service.Cancel(status.ID); err != nil {
		t.Fatalf("Cancel: %v", err)
	}
	if len(store.uploads) != 0 {
		t.Fatalf("staging upload left behind: %v", store.uploads)
	}
}

func TestSharedUploadSessionAndInstantShare(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	content := []byte("shared content")
	hash := sha256Hex(content)

	first, err := service.Create("first.bin", int64(len(content)), "application/octet-stream", hash)
	if err != nil {
		t.Fatalf("first Create: %v", err)
	}
	second, err := service.Create("second.txt", int64(len(content)), "text/plain", hash)
	if err != nil {
		t.Fatalf("second Create: %v", err)
	}
	if second.ID == first.ID || second.State != StateUploading || second.Name != "second.txt" {
		t.Fatalf("second status = %+v", second)
	}

	// Uploading through one record updates the shared session for all records.
	if _, err := service.WriteChunk(second.ID, 0, content); err != nil {
		t.Fatalf("WriteChunk second: %v", err)
	}
	firstStatus, err := service.Status(first.ID)
	if err != nil || len(firstStatus.ReceivedChunks) != 1 {
		t.Fatalf("first status after shared chunk = (%+v, %v)", firstStatus, err)
	}
	if _, err := service.Complete(first.ID); err != nil {
		t.Fatalf("Complete first: %v", err)
	}
	secondReady, err := service.ReadyFile(second.ID)
	if err != nil || secondReady.Name != "second.txt" {
		t.Fatalf("second ReadyFile = (%+v, %v)", secondReady, err)
	}
	if got := readFile(t, service, second.ID); got != string(content) {
		t.Fatalf("second content = %q", got)
	}
	if len(store.blobs) != 1 {
		t.Fatalf("blob count = %d, want 1", len(store.blobs))
	}

	// Content already in the blob cache is an instant share: a fresh record
	// with the new request's name/mime, no upload session, no new bytes.
	third, err := service.Create("third.mp4", int64(len(content)), "video/mp4", hash)
	if err != nil {
		t.Fatalf("third Create: %v", err)
	}
	if third.State != StateReady || third.ID == first.ID || third.Name != "third.mp4" || third.Mime != "video/mp4" {
		t.Fatalf("instant share status = %+v", third)
	}
	if third.Chunks != 1 || len(third.ReceivedChunks) != 1 {
		t.Fatalf("instant share chunks = %+v", third)
	}
	if got := readFile(t, service, third.ID); got != string(content) {
		t.Fatalf("instant share content = %q", got)
	}
	if len(store.blobs) != 1 {
		t.Fatalf("blob count after instant share = %d, want 1", len(store.blobs))
	}
}

func TestInstantShareAfterRestart(t *testing.T) {
	store := newMemStore()
	first := newService(t, store)
	content := []byte("survives restart")
	hash := sha256Hex(content)
	status, err := first.Create("a.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := first.WriteChunk(status.ID, 0, content); err != nil {
		t.Fatalf("WriteChunk: %v", err)
	}
	if _, err := first.Complete(status.ID); err != nil {
		t.Fatalf("Complete: %v", err)
	}

	second := newService(t, store)
	result, err := second.Create("b.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("Create on restarted service: %v", err)
	}
	if result.State != StateReady {
		t.Fatalf("restarted instant share state = %s", result.State)
	}
	if got := readFile(t, second, result.ID); got != string(content) {
		t.Fatalf("restarted content = %q", got)
	}
}

func TestUploadValidationAndDiskWithoutTotalQuota(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	hash := sha256Hex([]byte("x"))

	for _, tc := range []struct {
		name string
		size int64
		mime string
		hash string
		want error
	}{
		{"", 1, "", hash, ErrBadRequest},
		{"a/b", 1, "", hash, ErrBadRequest},
		{"a.bin", -1, "", hash, ErrBadRequest},
		{"a.bin", 1, "mime\x00bad", hash, ErrBadRequest},
		{"a.bin", 1, "", "not-a-hash", ErrBadRequest},
		{"a.bin", 1, "", strings.Repeat("A", 64), ErrBadRequest},
	} {
		if _, err := service.Create(tc.name, tc.size, tc.mime, tc.hash); !errors.Is(err, tc.want) {
			t.Errorf("Create(%q, %d, %q, %q) = %v, want %v", tc.name, tc.size, tc.mime, tc.hash, err, tc.want)
		}
	}

	store.free = 10
	if _, err := service.Create("big.bin", 11, "", sha256Hex([]byte("big"))); !errors.Is(err, ErrDiskFull) {
		t.Fatalf("Create with little disk = %v, want ErrDiskFull", err)
	}
	store.free = 1 << 40
	store.freeErr = errors.New("statfs failed")
	if _, err := service.Create("big.bin", 1, "", sha256Hex([]byte("y"))); !errors.Is(err, ErrStorage) {
		t.Fatalf("Create with statfs failure = %v, want ErrStorage", err)
	}
	store.freeErr = nil

	// There is no total cache quota or single-file limit: three distinct 8 GiB
	// uploads and one above the old 8 GiB limit succeed as long as disk allows.
	const eightGiB int64 = 8 << 30
	one, err := service.Create("one.bin", eightGiB, "", sha256Hex([]byte("one")))
	if err != nil {
		t.Fatalf("first 8 GiB: %v", err)
	}
	shared, err := service.Create("one-copy.bin", eightGiB, "", sha256Hex([]byte("one")))
	if err != nil {
		t.Fatalf("shared session: %v", err)
	}
	if shared.ID == one.ID {
		t.Fatal("shared session returned the same record id")
	}
	second, err := service.Create("two.bin", eightGiB, "", sha256Hex([]byte("two")))
	if err != nil {
		t.Fatalf("second 8 GiB: %v", err)
	}
	third, err := service.Create("three.bin", eightGiB, "", sha256Hex([]byte("three")))
	if err != nil {
		t.Fatalf("third 8 GiB without quota: %v", err)
	}
	overOldLimit, err := service.Create("over-old-limit.bin", eightGiB+1, "", sha256Hex([]byte("four")))
	if err != nil {
		t.Fatalf("above old 8 GiB limit: %v", err)
	}
	for _, id := range []string{one.ID, shared.ID, second.ID, third.ID, overOldLimit.ID} {
		if err := service.Cancel(id); err != nil {
			t.Fatalf("Cancel %s: %v", id, err)
		}
	}
	if len(store.uploads) != 0 {
		t.Fatalf("staging uploads left behind: %d", len(store.uploads))
	}
}

func TestCompleteIncompleteAndUnknownIDs(t *testing.T) {
	service := newService(t, newMemStore())
	hash := sha256Hex([]byte("abc"))
	status, err := service.Create("a.bin", 3, "", hash)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := service.Complete(status.ID); !errors.Is(err, ErrIncomplete) {
		t.Fatalf("Complete before chunks = %v, want ErrIncomplete", err)
	}
	if _, err := service.Status("not-a-valid-id"); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("Status unknown id = %v", err)
	}
	if _, err := service.WriteChunk("not-a-valid-id", 0, []byte("x")); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("WriteChunk unknown id = %v", err)
	}
	if _, err := service.Complete("not-a-valid-id"); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("Complete unknown id = %v", err)
	}
	if err := service.Cancel("not-a-valid-id"); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("Cancel unknown id = %v", err)
	}
}

func TestRegisterLinkedFile(t *testing.T) {
	service := newService(t, newMemStore())
	path := filepath.Join(t.TempDir(), "片段 1.mp4")
	if err := os.WriteFile(path, []byte("video"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	file, err := service.RegisterLinked(path)
	if err != nil {
		t.Fatalf("RegisterLinked: %v", err)
	}
	if file.Name != "片段 1.mp4" || file.Size != 5 || file.State != StateReady || file.Hash != "" {
		t.Fatalf("linked file = %+v", file)
	}
	if _, err := service.Status(file.ID); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("Status linked = %v, want ErrUploadNotFound", err)
	}
	if _, err := service.WriteChunk(file.ID, 0, []byte("x")); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("WriteChunk linked = %v, want ErrUploadNotFound", err)
	}
	if _, err := service.ReadyFile(file.ID); err != nil {
		t.Fatalf("ReadyFile linked: %v", err)
	}
	opened, err := service.Open(file.ID)
	if err != nil {
		t.Fatalf("Open linked: %v", err)
	}
	content, err := io.ReadAll(opened.Reader)
	if err != nil {
		t.Fatalf("ReadAll: %v", err)
	}
	if err := opened.Reader.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if string(content) != "video" {
		t.Fatalf("content = %q", content)
	}

	changed := time.Now().Add(time.Hour)
	if err := os.WriteFile(path, []byte("VIDEO"), 0o644); err != nil {
		t.Fatalf("WriteFile change: %v", err)
	}
	if err := os.Chtimes(path, changed, changed); err != nil {
		t.Fatalf("Chtimes: %v", err)
	}
	if _, err := service.Open(file.ID); !errors.Is(err, ErrGone) {
		t.Fatalf("Open changed source = %v, want ErrGone", err)
	}
	if err := service.Cancel(file.ID); err != nil {
		t.Fatalf("Cancel linked: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("linked source was removed: %v", err)
	}
	if err := service.Cancel(file.ID); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("Cancel linked twice = %v, want ErrUploadNotFound", err)
	}
}

func TestRegisterLinkedRejectsBadSources(t *testing.T) {
	service := newService(t, newMemStore())
	if _, err := service.RegisterLinked(filepath.Join(t.TempDir(), "missing")); !errors.Is(err, ErrSource) {
		t.Fatalf("missing source = %v, want ErrSource", err)
	}
	if _, err := service.RegisterLinked(t.TempDir()); !errors.Is(err, ErrSource) {
		t.Fatalf("directory source = %v, want ErrSource", err)
	}
	path := filepath.Join(t.TempDir(), "huge.bin")
	f, err := os.Create(path)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if err := f.Truncate(8<<30 + 1); err != nil {
		t.Fatalf("Truncate: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	// There is no single-file limit for linked sources either.
	huge, err := service.RegisterLinked(path)
	if err != nil {
		t.Fatalf("RegisterLinked huge source: %v", err)
	}
	if huge.Size != 8<<30+1 {
		t.Fatalf("huge source size = %d", huge.Size)
	}
}

func TestCacheUsageAndClear(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	content := []byte("cache me")
	hash := sha256Hex(content)
	status, err := service.Create("a.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if used := service.CacheUsage(); used != 0 {
		t.Fatalf("CacheUsage before upload = %d, want 0", used)
	}
	// An active upload forbids clearing the cache.
	if _, err := service.ClearCache(); !errors.Is(err, ErrCacheBusy) {
		t.Fatalf("ClearCache while uploading = %v, want ErrCacheBusy", err)
	}
	if _, err := service.WriteChunk(status.ID, 0, content); err != nil {
		t.Fatalf("WriteChunk: %v", err)
	}
	if _, err := service.Complete(status.ID); err != nil {
		t.Fatalf("Complete: %v", err)
	}
	if used := service.CacheUsage(); used != int64(len(content)) {
		t.Fatalf("CacheUsage after upload = %d, want %d", used, len(content))
	}
	freed, err := service.ClearCache()
	if err != nil || freed != int64(len(content)) {
		t.Fatalf("ClearCache = (%d, %v), want %d", freed, err, len(content))
	}
	if used := service.CacheUsage(); used != 0 {
		t.Fatalf("CacheUsage after clear = %d, want 0", used)
	}
	if _, err := service.Open(status.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Open after clear = %v, want ErrNotFound", err)
	}
	// The content is gone, so the next Create is a normal upload again.
	again, err := service.Create("a.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("Create after clear: %v", err)
	}
	if again.State != StateUploading {
		t.Fatalf("state after clear = %s, want uploading", again.State)
	}
}

func TestIdleUploadSessionsAreReleased(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	now := time.Unix(1_800_000_000, 0)
	service.now = func() time.Time { return now }

	content := []byte("idle upload")
	hash := sha256Hex(content)
	first, err := service.Create("first.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("first Create: %v", err)
	}
	second, err := service.Create("second.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("second Create: %v", err)
	}
	if _, err := service.WriteChunk(first.ID, 0, content); err != nil {
		t.Fatalf("WriteChunk: %v", err)
	}

	now = now.Add(uploadIdleTimeout - time.Minute)
	otherContent := []byte("other upload")
	other, err := service.Create("other.bin", int64(len(otherContent)), "", sha256Hex(otherContent))
	if err != nil {
		t.Fatalf("Create other: %v", err)
	}
	if _, err := service.ClearCache(); !errors.Is(err, ErrCacheBusy) {
		t.Fatalf("ClearCache with active sessions = %v, want ErrCacheBusy", err)
	}

	now = now.Add(2 * time.Minute)
	if _, err := service.Status(first.ID); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("Status expired first = %v, want ErrUploadNotFound", err)
	}
	if _, err := service.Status(second.ID); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("Status expired second = %v, want ErrUploadNotFound", err)
	}
	if _, err := service.Status(other.ID); err != nil {
		t.Fatalf("recent session was cleaned: %v", err)
	}
	service.mu.Lock()
	sessions, uploads := len(service.sessions), len(store.uploads)
	reserved := service.reservedBytes
	service.mu.Unlock()
	if sessions != 1 || uploads != 1 || reserved != int64(len(otherContent)) {
		t.Fatalf("after sweep: sessions=%d uploads=%d reserved=%d, want 1/1/%d", sessions, uploads, reserved, len(otherContent))
	}
	if len(service.records) != 1 {
		t.Fatalf("records after sweep = %d, want 1 (the other upload)", len(service.records))
	}
	if err := service.Cancel(other.ID); err != nil {
		t.Fatalf("Cancel other: %v", err)
	}
	if freed, err := service.ClearCache(); err != nil || freed != 0 {
		t.Fatalf("ClearCache after cleanup = (%d, %v), want (0, nil)", freed, err)
	}
}

func TestFinishedRecordIdleExpiryKeepsBlob(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	now := time.Unix(1_800_000_000, 0)
	service.now = func() time.Time { return now }

	content := []byte("finished record")
	hash := sha256Hex(content)
	status, err := service.Create("a.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := service.WriteChunk(status.ID, 0, content); err != nil {
		t.Fatalf("WriteChunk: %v", err)
	}
	if _, err := service.Complete(status.ID); err != nil {
		t.Fatalf("Complete: %v", err)
	}

	now = now.Add(recordIdleTimeout - time.Hour)
	if _, err := service.ReadyFile(status.ID); err != nil {
		t.Fatalf("ReadyFile before idle timeout: %v", err)
	}
	now = now.Add(time.Hour + time.Second)
	if _, err := service.Status(status.ID); err != nil {
		t.Fatalf("Status after touch: %v", err)
	}
	now = now.Add(recordIdleTimeout + time.Second)
	if _, err := service.Status(status.ID); !errors.Is(err, ErrUploadNotFound) {
		t.Fatalf("Status expired ready record = %v, want ErrUploadNotFound", err)
	}
	if len(store.blobs[hash]) != len(content) {
		t.Fatalf("blob was removed with the record")
	}
	again, err := service.Create("a-copy.bin", int64(len(content)), "", hash)
	if err != nil {
		t.Fatalf("Create after record expiry: %v", err)
	}
	if again.State != StateReady || again.ID == status.ID {
		t.Fatalf("instant share after record expiry = %+v", again)
	}
}

func TestDiskSpaceReservationCountsActiveUploads(t *testing.T) {
	store := newMemStore()
	store.free = 100
	service := newService(t, store)
	first, err := service.Create("first.bin", 60, "", sha256Hex([]byte("first")))
	if err != nil {
		t.Fatalf("first Create: %v", err)
	}
	if _, err := service.Create("second.bin", 50, "", sha256Hex([]byte("second"))); !errors.Is(err, ErrDiskFull) {
		t.Fatalf("overcommitted Create = %v, want ErrDiskFull", err)
	}
	if err := service.Cancel(first.ID); err != nil {
		t.Fatalf("Cancel: %v", err)
	}
	second, err := service.Create("second.bin", 50, "", sha256Hex([]byte("second")))
	if err != nil {
		t.Fatalf("Create after releasing reservation: %v", err)
	}
	if err := service.Cancel(second.ID); err != nil {
		t.Fatalf("Cancel second: %v", err)
	}
}

// blockingOpenStore pauses the first complete call inside hashUpload so a
// second Complete can exercise the session.Completing wait path.
type blockingOpenStore struct {
	*memStore
	started chan struct{}
	release chan struct{}
	opens   atomic.Int32
}

func (b *blockingOpenStore) OpenUpload(id string) (io.ReadSeekCloser, error) {
	b.opens.Add(1)
	select {
	case b.started <- struct{}{}:
	default:
	}
	<-b.release
	return b.memStore.OpenUpload(id)
}

func TestConcurrentCompleteWaitsForVerification(t *testing.T) {
	base := newMemStore()
	store := &blockingOpenStore{
		memStore: base,
		started:  make(chan struct{}, 1),
		release:  make(chan struct{}),
	}
	service := newService(t, store)
	content := []byte("concurrent complete")
	status, err := service.Create("a.bin", int64(len(content)), "", sha256Hex(content))
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := service.WriteChunk(status.ID, 0, content); err != nil {
		t.Fatalf("WriteChunk: %v", err)
	}

	results := make(chan error, 2)
	go func() {
		file, err := service.Complete(status.ID)
		if err == nil && file.State != StateReady {
			err = fmt.Errorf("first Complete state = %s", file.State)
		}
		results <- err
	}()
	<-store.started

	go func() {
		file, err := service.Complete(status.ID)
		if err == nil && file.State != StateReady {
			err = fmt.Errorf("second Complete state = %s", file.State)
		}
		results <- err
	}()
	close(store.release)
	for i := 0; i < 2; i++ {
		if err := <-results; err != nil {
			t.Fatalf("concurrent Complete: %v", err)
		}
	}
	if count := store.opens.Load(); count != 1 {
		t.Fatalf("hashUpload opened staging %d times, want 1", count)
	}
	if got := readFile(t, service, status.ID); got != string(content) {
		t.Fatalf("content = %q", got)
	}
}

func TestSampledHashLargeUpload(t *testing.T) {
	store := newMemStore()
	service := newService(t, store)
	size := domain.SampledHashThreshold + 1
	content := make([]byte, size)
	for i := range content {
		content[i] = byte(i % 251)
	}
	const sampled = "4eebd7dc4c98d7b739d62720674a4a40205ce09d5b4e9e7c3dad9d073b0466bd"
	digest, err := hashStagedFile(bytes.NewReader(content), size)
	if err != nil || digest != sampled {
		t.Fatalf("hashStagedFile sampled digest = (%s, %v), want %s", digest, err, sampled)
	}

	status, err := service.Create("large.bin", size, "", sampled)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	chunks := domain.ChunkCount(size)
	for index := int64(0); index < chunks; index++ {
		start := index * ChunkSize
		end := start + ChunkSize
		if end > size {
			end = size
		}
		if _, err := service.WriteChunk(status.ID, index, content[start:end]); err != nil {
			t.Fatalf("WriteChunk %d: %v", index, err)
		}
	}
	file, err := service.Complete(status.ID)
	if err != nil {
		t.Fatalf("Complete large sampled hash: %v", err)
	}
	if file.State != StateReady || file.Hash != sampled {
		t.Fatalf("completed file = %+v", file)
	}
	if len(store.blobs[sampled]) != int(size) {
		t.Fatalf("stored blob size = %d, want %d", len(store.blobs[sampled]), size)
	}

	// A full SHA-256 of the same bytes is not the sampler's claimed hash and
	// must be treated as a mismatch rather than promoted.
	wrong, err := service.Create("large-wrong.bin", size, "", sha256Hex(content))
	if err != nil {
		t.Fatalf("Create wrong hash: %v", err)
	}
	for index := int64(0); index < chunks; index++ {
		start := index * ChunkSize
		end := start + ChunkSize
		if end > size {
			end = size
		}
		if _, err := service.WriteChunk(wrong.ID, index, content[start:end]); err != nil {
			t.Fatalf("WriteChunk wrong %d: %v", index, err)
		}
	}
	if _, err := service.Complete(wrong.ID); !errors.Is(err, ErrHashMismatch) {
		t.Fatalf("Complete with full SHA-256 for large file = %v, want ErrHashMismatch", err)
	}
	if err := service.Cancel(wrong.ID); err != nil {
		t.Fatalf("Cancel wrong: %v", err)
	}
}
