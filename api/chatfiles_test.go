package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/usecase/chatfile"
)

type testBlobStore struct {
	mu        sync.Mutex
	uploads   map[string][]byte
	blobs     map[string][]byte
	free      int64
	createErr error
}

func newTestBlobStore() *testBlobStore {
	return &testBlobStore{
		uploads: make(map[string][]byte),
		blobs:   make(map[string][]byte),
		free:    1 << 40,
	}
}

func (s *testBlobStore) CreateUpload(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.createErr != nil {
		return s.createErr
	}
	s.uploads[id] = []byte{}
	return nil
}

func (s *testBlobStore) WriteUploadAt(id string, offset int64, p []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, ok := s.uploads[id]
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
	s.uploads[id] = data
	return nil
}

func (s *testBlobStore) UploadSize(id string) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, ok := s.uploads[id]
	if !ok {
		return 0, os.ErrNotExist
	}
	return int64(len(data)), nil
}

type testReadSeekCloser struct {
	*bytes.Reader
}

func (testReadSeekCloser) Close() error { return nil }

func (s *testBlobStore) OpenUpload(id string) (io.ReadSeekCloser, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, ok := s.uploads[id]
	if !ok {
		return nil, os.ErrNotExist
	}
	return testReadSeekCloser{bytes.NewReader(data)}, nil
}

func (s *testBlobStore) PromoteUpload(uploadID, hash string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, ok := s.uploads[uploadID]
	if !ok {
		return false, os.ErrNotExist
	}
	if existing, ok := s.blobs[hash]; ok {
		if len(existing) != len(data) {
			return false, errors.New("blob size mismatch")
		}
		delete(s.uploads, uploadID)
		return false, nil
	}
	s.blobs[hash] = append([]byte(nil), data...)
	delete(s.uploads, uploadID)
	return true, nil
}

func (s *testBlobStore) DeleteUpload(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.uploads, id)
	return nil
}

func (s *testBlobStore) BlobSize(hash string) (int64, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, ok := s.blobs[hash]
	if !ok {
		return 0, false, nil
	}
	return int64(len(data)), true, nil
}

func (s *testBlobStore) OpenBlob(hash string) (io.ReadSeekCloser, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, ok := s.blobs[hash]
	if !ok {
		return nil, os.ErrNotExist
	}
	return testReadSeekCloser{bytes.NewReader(data)}, nil
}

func (s *testBlobStore) BlobUsage() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var total int64
	for _, data := range s.blobs {
		total += int64(len(data))
	}
	return total, nil
}

func (s *testBlobStore) ClearBlobs() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var freed int64
	for hash, data := range s.blobs {
		freed += int64(len(data))
		delete(s.blobs, hash)
	}
	return freed, nil
}

func (s *testBlobStore) StatPath(path string) (int64, time.Time, bool, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, time.Time{}, false, err
	}
	return info.Size(), info.ModTime(), info.Mode().IsRegular(), nil
}

func (s *testBlobStore) OpenPath(path string) (io.ReadSeekCloser, error) {
	return os.Open(path)
}

func (s *testBlobStore) FreeSpace() (int64, error) {
	return s.free, nil
}

func newTestChatFiles() *chatfile.Service {
	service, err := chatfile.New(newTestBlobStore())
	if err != nil {
		panic(err)
	}
	return service
}

func newChatFileTestEngine(t *testing.T) (*gin.Engine, *chatfile.Service) {
	t.Helper()
	service, err := chatfile.New(newTestBlobStore())
	if err != nil {
		t.Fatalf("chatfile.New: %v", err)
	}
	return NewRouter(http.NotFoundHandler(), Deps{
		ChatFiles: service,
		LANHost:   func() (string, bool) { return "192.168.1.10", true },
	}), service
}

func fileSHA256(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

func serveChatFileRequest(engine *gin.Engine, method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	return rec
}

func createStatus(t *testing.T, engine *gin.Engine, name string, size int64, mime, hash string) chatFileStatusDTO {
	t.Helper()
	body, err := json.Marshal(createFileRequest{Name: name, Size: size, Mime: mime, Hash: hash})
	if err != nil {
		t.Fatalf("marshal create request: %v", err)
	}
	rec := serveChatFileRequest(engine, http.MethodPost, "/api/chat/files", string(body), map[string]string{"Content-Type": "application/json"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create upload status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var created chatFileStatusDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode create response: %v", err)
	}
	return created
}

func putFileChunk(t *testing.T, engine *gin.Engine, id string, index int64, body string) *httptest.ResponseRecorder {
	t.Helper()
	return serveChatFileRequest(engine, http.MethodPut, "/api/chat/files/"+id+"/chunks/"+strconv.FormatInt(index, 10), body, nil)
}

func TestChatFileUploadAndDownloadFlow(t *testing.T) {
	engine, _ := newChatFileTestEngine(t)
	const content = "0123456789"
	const name = "报告 2026.bin"
	hash := fileSHA256(content)
	created := createStatus(t, engine, name, int64(len(content)), "application/octet-stream", hash)
	if !chatfile.ValidID(created.ID) || created.Hash != hash {
		t.Fatalf("created = %+v", created)
	}
	if created.ChunkSize != chatfile.ChunkSize || created.State != "uploading" || len(created.ReceivedChunks) != 0 {
		t.Fatalf("created = %+v", created)
	}
	base := "/api/chat/files/" + created.ID

	rec := serveChatFileRequest(engine, http.MethodGet, base, "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var status chatFileStatusDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatalf("decode status: %v", err)
	}
	if status.State != "uploading" || len(status.ReceivedChunks) != 0 || status.Chunks != 1 || status.ChunkSize != chatfile.ChunkSize {
		t.Fatalf("status = %+v", status)
	}

	rec = putFileChunk(t, engine, created.ID, 0, content)
	if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
		t.Fatalf("chunk = %d %q, want 204 empty", rec.Code, rec.Body.String())
	}
	// Retrying a stored chunk is idempotent even if the retry body differs.
	rec = putFileChunk(t, engine, created.ID, 0, "xx")
	if rec.Code != http.StatusNoContent {
		t.Fatalf("duplicate chunk = %d %q", rec.Code, rec.Body.String())
	}

	rec = serveChatFileRequest(engine, http.MethodPost, base+"/complete", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("complete status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var meta chatFileMetaDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &meta); err != nil {
		t.Fatalf("decode complete: %v", err)
	}
	if meta.ID != created.ID || meta.Name != name || meta.Size != int64(len(content)) || meta.Mime != "application/octet-stream" {
		t.Fatalf("meta = %+v", meta)
	}

	rec = serveChatFileRequest(engine, http.MethodGet, base, "", nil)
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatalf("decode ready status: %v", err)
	}
	if status.State != "ready" || len(status.ReceivedChunks) != 1 || status.ReceivedChunks[0] != 0 {
		t.Fatalf("ready status = %+v", status)
	}

	contentURL := base + "/content"
	rec = serveChatFileRequest(engine, http.MethodGet, contentURL, "", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != content {
		t.Fatalf("content = %d %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
		t.Fatalf("content-type = %q", got)
	}
	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("nosniff header = %q", got)
	}
	if got := rec.Header().Get("Accept-Ranges"); got != "bytes" {
		t.Fatalf("accept-ranges = %q", got)
	}
	disposition := rec.Header().Get("Content-Disposition")
	if !strings.HasPrefix(disposition, "attachment; ") || !strings.Contains(disposition, url.PathEscape(name)) {
		t.Fatalf("content-disposition = %q", disposition)
	}

	rec = serveChatFileRequest(engine, http.MethodHead, contentURL, "", nil)
	if rec.Code != http.StatusOK || rec.Body.Len() != 0 {
		t.Fatalf("HEAD = %d, body len %d", rec.Code, rec.Body.Len())
	}
	if rec.Header().Get("Content-Length") != "10" {
		t.Fatalf("HEAD content-length = %q", rec.Header().Get("Content-Length"))
	}

	rangeCases := []struct {
		header string
		code   int
		body   string
	}{
		{"bytes=2-5", http.StatusPartialContent, "2345"},
		{"bytes=7-", http.StatusPartialContent, "789"},
		{"bytes=-3", http.StatusPartialContent, "789"},
		{"bytes=0-1,3-4", http.StatusOK, content},
	}
	for _, tc := range rangeCases {
		rec = serveChatFileRequest(engine, http.MethodGet, contentURL, "", map[string]string{"Range": tc.header})
		if rec.Code != tc.code || rec.Body.String() != tc.body {
			t.Errorf("Range %q = %d %q, want %d %q", tc.header, rec.Code, rec.Body.String(), tc.code, tc.body)
		}
	}
	rec = serveChatFileRequest(engine, http.MethodGet, contentURL, "", map[string]string{"Range": "bytes=2-5"})
	if rec.Header().Get("Content-Range") != "bytes 2-5/10" {
		t.Fatalf("content-range = %q", rec.Header().Get("Content-Range"))
	}

	for _, header := range []string{"bytes=10-", "bytes=abc", "items=0-3", "bytes=5-2", "bytes=-0"} {
		rec = serveChatFileRequest(engine, http.MethodGet, contentURL, "", map[string]string{"Range": header})
		if rec.Code != http.StatusRequestedRangeNotSatisfiable {
			t.Errorf("Range %q status = %d, want 416", header, rec.Code)
			continue
		}
		if rec.Header().Get("Content-Range") != "bytes */10" {
			t.Errorf("Range %q content-range = %q", header, rec.Header().Get("Content-Range"))
		}
		if got := decodeError(t, rec).Code; got != CodeFileRangeNotSatisfiable {
			t.Errorf("Range %q code = %q", header, got)
		}
	}

	rec = serveChatFileRequest(engine, http.MethodDelete, base, "", nil)
	if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
		t.Fatalf("DELETE = %d %q", rec.Code, rec.Body.String())
	}
	rec = serveChatFileRequest(engine, http.MethodGet, contentURL, "", nil)
	if rec.Code != http.StatusNotFound || decodeError(t, rec).Code != CodeFileNotFound {
		t.Fatalf("content after delete = %d %s", rec.Code, rec.Body.String())
	}
	rec = serveChatFileRequest(engine, http.MethodGet, base, "", nil)
	if rec.Code != http.StatusNotFound || decodeError(t, rec).Code != CodeFileUploadNotFound {
		t.Fatalf("status after delete = %d %s", rec.Code, rec.Body.String())
	}
}

func TestChatFileOutOfOrderChunksAndValidation(t *testing.T) {
	engine, _ := newChatFileTestEngine(t)
	first := strings.Repeat("a", int(chatfile.ChunkSize))
	last := "12345"
	content := first + last
	created := createStatus(t, engine, "big.bin", int64(len(content)), "", fileSHA256(content))
	if created.Chunks != 2 {
		t.Fatalf("chunks = %d, want 2", created.Chunks)
	}

	// Later chunk first is allowed now that chunks can upload concurrently.
	rec := putFileChunk(t, engine, created.ID, 1, last)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("last chunk first = %d %s", rec.Code, rec.Body.String())
	}
	rec = serveChatFileRequest(engine, http.MethodGet, "/api/chat/files/"+created.ID, "", nil)
	var status chatFileStatusDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatalf("decode status: %v", err)
	}
	if len(status.ReceivedChunks) != 1 || status.ReceivedChunks[0] != 1 {
		t.Fatalf("received = %v, want [1]", status.ReceivedChunks)
	}

	if rec := putFileChunk(t, engine, created.ID, 0, "short"); rec.Code != http.StatusBadRequest || decodeError(t, rec).Code != CodeFileChunkSizeMismatch {
		t.Fatalf("short chunk = %d %s", rec.Code, rec.Body.String())
	}
	if rec := putFileChunk(t, engine, created.ID, 2, last); rec.Code != http.StatusBadRequest || decodeError(t, rec).Code != CodeFileBadRequest {
		t.Fatalf("out of range chunk = %d %s", rec.Code, rec.Body.String())
	}
	if rec := serveChatFileRequest(engine, http.MethodPut, "/api/chat/files/"+created.ID+"/chunks/x", last, nil); rec.Code != http.StatusBadRequest || decodeError(t, rec).Code != CodeFileBadRequest {
		t.Fatalf("bad index = %d %s", rec.Code, rec.Body.String())
	}
	if rec := putFileChunk(t, engine, created.ID, 0, first); rec.Code != http.StatusNoContent {
		t.Fatalf("first chunk = %d %s", rec.Code, rec.Body.String())
	}
	if rec := serveChatFileRequest(engine, http.MethodPost, "/api/chat/files/"+created.ID+"/complete", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("complete = %d %s", rec.Code, rec.Body.String())
	}
	rec = serveChatFileRequest(engine, http.MethodGet, "/api/chat/files/"+created.ID, "", nil)
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatalf("decode ready status: %v", err)
	}
	if status.State != "ready" || len(status.ReceivedChunks) != 2 || status.ReceivedChunks[0] != 0 || status.ReceivedChunks[1] != 1 {
		t.Fatalf("ready status = %+v", status)
	}
	rec = putFileChunk(t, engine, created.ID, 0, first)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("write after ready should be an idempotent no-op: %d %s", rec.Code, rec.Body.String())
	}
}

func TestChatFileInstantShare(t *testing.T) {
	engine, _ := newChatFileTestEngine(t)
	content := "shared content"
	hash := fileSHA256(content)
	first := createStatus(t, engine, "first.bin", int64(len(content)), "application/octet-stream", hash)
	if rec := putFileChunk(t, engine, first.ID, 0, content); rec.Code != http.StatusNoContent {
		t.Fatalf("chunk = %d %s", rec.Code, rec.Body.String())
	}
	if rec := serveChatFileRequest(engine, http.MethodPost, "/api/chat/files/"+first.ID+"/complete", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("complete = %d %s", rec.Code, rec.Body.String())
	}

	// A second sender with the same content gets a ready record immediately.
	second := createStatus(t, engine, "second-name.txt", int64(len(content)), "text/plain", hash)
	if second.State != "ready" || second.ID == first.ID || second.Name != "second-name.txt" || second.Mime != "text/plain" {
		t.Fatalf("instant share = %+v", second)
	}
	if len(second.ReceivedChunks) != 1 || second.ReceivedChunks[0] != 0 {
		t.Fatalf("instant share chunks = %+v", second)
	}
	rec := serveChatFileRequest(engine, http.MethodGet, "/api/chat/files/"+second.ID+"/content", "", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != content {
		t.Fatalf("instant share content = %d %q", rec.Code, rec.Body.String())
	}
	if disposition := rec.Header().Get("Content-Disposition"); !strings.Contains(disposition, "second-name.txt") {
		t.Fatalf("instant share disposition = %q", disposition)
	}
}

func TestChatFileUploadErrors(t *testing.T) {
	engine, _ := newChatFileTestEngine(t)
	hash := fileSHA256("x")

	post := func(body string) *httptest.ResponseRecorder {
		return serveChatFileRequest(engine, http.MethodPost, "/api/chat/files", body, map[string]string{"Content-Type": "application/json"})
	}
	if rec := post("{"); rec.Code != http.StatusBadRequest || decodeError(t, rec).Code != CodeFileBadRequest {
		t.Fatalf("bad json = %d %s", rec.Code, rec.Body.String())
	}
	if rec := post(`{"name":"a/b","size":1,"hash":"` + hash + `"}`); rec.Code != http.StatusBadRequest || decodeError(t, rec).Code != CodeFileBadRequest {
		t.Fatalf("bad name = %d %s", rec.Code, rec.Body.String())
	}
	if rec := post(`{"name":"a.bin","size":-1,"hash":"` + hash + `"}`); rec.Code != http.StatusBadRequest || decodeError(t, rec).Code != CodeFileBadRequest {
		t.Fatalf("negative size = %d %s", rec.Code, rec.Body.String())
	}
	if rec := post(`{"name":"a.bin","size":1,"hash":"short"}`); rec.Code != http.StatusBadRequest || decodeError(t, rec).Code != CodeFileBadRequest {
		t.Fatalf("bad hash = %d %s", rec.Code, rec.Body.String())
	}
	// 不再有单文件大小上限：超过旧 8 GiB 上限的大小只要磁盘允许就能创建上传。
	overOldLimit := `{"name":"over-old-limit.bin","size":` + strconv.FormatInt(9<<30, 10) + `,"hash":"` + strings.Repeat("d", 64) + `"}`
	if rec := post(overOldLimit); rec.Code != http.StatusCreated {
		t.Fatalf("over old 8 GiB limit = %d %s", rec.Code, rec.Body.String())
	}

	created := createStatus(t, engine, "small.bin", 3, "", fileSHA256("abc"))
	base := "/api/chat/files/" + created.ID
	if rec := serveChatFileRequest(engine, http.MethodPost, base+"/complete", "", nil); rec.Code != http.StatusConflict || decodeError(t, rec).Code != CodeFileIncomplete {
		t.Fatalf("incomplete = %d %s", rec.Code, rec.Body.String())
	}
	if rec := serveChatFileRequest(engine, http.MethodGet, base+"/content", "", nil); rec.Code != http.StatusNotFound || decodeError(t, rec).Code != CodeFileNotFound {
		t.Fatalf("content while uploading = %d %s", rec.Code, rec.Body.String())
	}
	if rec := putFileChunk(t, engine, created.ID, 0, strings.Repeat("a", int(chatfile.ChunkSize)+1)); rec.Code != http.StatusBadRequest || decodeError(t, rec).Code != CodeFileChunkSizeMismatch {
		t.Fatalf("oversized chunk = %d %s", rec.Code, rec.Body.String())
	}
	if rec := putFileChunk(t, engine, created.ID, 0, "abc"); rec.Code != http.StatusNoContent {
		t.Fatalf("valid chunk = %d %s", rec.Code, rec.Body.String())
	}
	if rec := serveChatFileRequest(engine, http.MethodPost, base+"/complete", "", nil); rec.Code != http.StatusOK {
		t.Fatalf("complete = %d %s", rec.Code, rec.Body.String())
	}

	// Wrong content for the claimed hash is refused at complete.
	mismatch := createStatus(t, engine, "mismatch.bin", 3, "", fileSHA256("different"))
	if rec := putFileChunk(t, engine, mismatch.ID, 0, "abc"); rec.Code != http.StatusNoContent {
		t.Fatalf("mismatch chunk = %d %s", rec.Code, rec.Body.String())
	}
	if rec := serveChatFileRequest(engine, http.MethodPost, "/api/chat/files/"+mismatch.ID+"/complete", "", nil); rec.Code != http.StatusUnprocessableEntity || decodeError(t, rec).Code != CodeFileHashMismatch {
		t.Fatalf("hash mismatch = %d %s", rec.Code, rec.Body.String())
	}

	for _, path := range []string{"/api/chat/files/not-a-valid-id", "/api/chat/files/not-a-valid-id/content"} {
		if rec := serveChatFileRequest(engine, http.MethodGet, path, "", nil); rec.Code != http.StatusNotFound {
			t.Errorf("GET %s = %d, want 404", path, rec.Code)
		}
	}
	if rec := serveChatFileRequest(engine, http.MethodDelete, "/api/chat/files/not-a-valid-id", "", nil); rec.Code != http.StatusNotFound || decodeError(t, rec).Code != CodeFileUploadNotFound {
		t.Fatalf("delete unknown = %d %s", rec.Code, rec.Body.String())
	}
	if rec := putFileChunk(t, engine, "not-a-valid-id", 0, "abc"); rec.Code != http.StatusNotFound || decodeError(t, rec).Code != CodeFileUploadNotFound {
		t.Fatalf("put unknown = %d %s", rec.Code, rec.Body.String())
	}
}

func TestChatFileLinkedDownload(t *testing.T) {
	service, err := chatfile.New(newTestBlobStore())
	if err != nil {
		t.Fatalf("chatfile.New: %v", err)
	}
	engine := NewRouter(http.NotFoundHandler(), Deps{ChatFiles: service})
	path := filepath.Join(t.TempDir(), "源文件.txt")
	if err := os.WriteFile(path, []byte("linked"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	file, err := service.RegisterLinked(path)
	if err != nil {
		t.Fatalf("RegisterLinked: %v", err)
	}
	rec := serveChatFileRequest(engine, http.MethodGet, "/api/chat/files/"+file.ID+"/content", "", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != "linked" {
		t.Fatalf("linked content = %d %q", rec.Code, rec.Body.String())
	}
	if !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/plain") {
		t.Fatalf("linked content-type = %q", rec.Header().Get("Content-Type"))
	}

	changed := time.Now().Add(time.Hour)
	if err := os.WriteFile(path, []byte("LINKED"), 0o644); err != nil {
		t.Fatalf("WriteFile change: %v", err)
	}
	if err := os.Chtimes(path, changed, changed); err != nil {
		t.Fatalf("Chtimes: %v", err)
	}
	rec = serveChatFileRequest(engine, http.MethodGet, "/api/chat/files/"+file.ID+"/content", "", nil)
	if rec.Code != http.StatusGone || decodeError(t, rec).Code != CodeFileGone {
		t.Fatalf("changed linked content = %d %s", rec.Code, rec.Body.String())
	}
}

func TestChatFileStorageAndDiskFailures(t *testing.T) {
	store := newTestBlobStore()
	service, err := chatfile.New(store)
	if err != nil {
		t.Fatalf("chatfile.New: %v", err)
	}
	engine := NewRouter(http.NotFoundHandler(), Deps{ChatFiles: service})
	hash := fileSHA256("x")
	post := func() *httptest.ResponseRecorder {
		return serveChatFileRequest(engine, http.MethodPost, "/api/chat/files", `{"name":"a.bin","size":2,"hash":"`+hash+`"}`, map[string]string{"Content-Type": "application/json"})
	}
	store.free = 1
	rec := post()
	if rec.Code != http.StatusInsufficientStorage || decodeError(t, rec).Code != CodeFileDiskFull {
		t.Fatalf("disk full = %d %s", rec.Code, rec.Body.String())
	}
	store.free = 1 << 40
	store.createErr = errors.New("disk failure")
	rec = post()
	if rec.Code != http.StatusInternalServerError || decodeError(t, rec).Code != CodeFileStorageFailed {
		t.Fatalf("storage failure = %d %s", rec.Code, rec.Body.String())
	}
}

func itoa(v int64) string {
	return strconv.FormatInt(v, 10)
}

// probeCreateUpload creates an upload through the real router and returns its
// record id. Zero-byte uploads use the real empty SHA-256 so complete probes
// can succeed.
func probeCreateUpload(t *testing.T, engine *gin.Engine, size int64) string {
	t.Helper()
	hash := strings.Repeat("a", 64)
	if size == 0 {
		hash = fileSHA256("")
	}
	body := `{"name":"probe.bin","size":` + itoa(size) + `,"mime":"application/octet-stream","hash":"` + hash + `"}`
	rec := serveChatFileRequest(engine, http.MethodPost, "/api/chat/files", body, map[string]string{"Content-Type": "application/json"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("probe create upload = %d %s", rec.Code, rec.Body.String())
	}
	var created chatFileStatusDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode probe upload: %v", err)
	}
	return created.ID
}

// probeCreateReadyFile uploads, completes and returns a ready file id.
func probeCreateReadyFile(t *testing.T, engine *gin.Engine, content string) string {
	t.Helper()
	hash := fileSHA256(content)
	body := `{"name":"probe.bin","size":` + itoa(int64(len(content))) + `,"mime":"application/octet-stream","hash":"` + hash + `"}`
	rec := serveChatFileRequest(engine, http.MethodPost, "/api/chat/files", body, map[string]string{"Content-Type": "application/json"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("probe create = %d %s", rec.Code, rec.Body.String())
	}
	var created chatFileStatusDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode probe create: %v", err)
	}
	if content != "" {
		rec = putFileChunk(t, engine, created.ID, 0, content)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("probe chunk = %d %s", rec.Code, rec.Body.String())
		}
	}
	rec = serveChatFileRequest(engine, http.MethodPost, "/api/chat/files/"+created.ID+"/complete", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("probe complete = %d %s", rec.Code, rec.Body.String())
	}
	return created.ID
}
