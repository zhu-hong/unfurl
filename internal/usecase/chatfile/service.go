package chatfile

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	domain "local/unfurl/internal/domain/chatfile"
)

// Re-exported domain rules for the HTTP and Wails boundaries.
const (
	ChunkSize      = domain.ChunkSize
	StateUploading = domain.StateUploading
	StateReady     = domain.StateReady
)

type (
	State = domain.State
	File  = domain.File
)

const (
	// uploadIdleTimeout releases abandoned upload sessions (and their staging)
	// after this much time without a create, status, chunk or complete call.
	uploadIdleTimeout = 30 * time.Minute
	// recordIdleTimeout bounds the in-memory record map for finished content.
	recordIdleTimeout = 24 * time.Hour
)

// ValidID exposes the file id rule to the HTTP and WS layers.
func ValidID(id string) bool { return domain.ValidID(id) }

// ValidHash exposes the SHA-256 rule to the HTTP layer.
func ValidHash(hash string) bool { return domain.ValidHash(hash) }

var (
	// ErrBadRequest reports an invalid name, size, mime type, hash or chunk index.
	ErrBadRequest = errors.New("invalid file request")
	// ErrDiskFull reports a filesystem without room for the declared size.
	ErrDiskFull = errors.New("disk full")
	// ErrUploadNotFound reports an unknown or linked id for upload operations.
	ErrUploadNotFound = errors.New("upload not found")
	// ErrChunkSize reports a chunk body with the wrong length.
	ErrChunkSize = errors.New("chunk size mismatch")
	// ErrIncomplete reports a complete call whose file is not fully written.
	ErrIncomplete = errors.New("upload incomplete")
	// ErrHashMismatch reports content that does not match its claimed SHA-256.
	ErrHashMismatch = errors.New("file hash mismatch")
	// ErrStorage reports a filesystem failure.
	ErrStorage = errors.New("file storage failure")
	// ErrNotFound reports an unknown or not-ready file.
	ErrNotFound = errors.New("file not found")
	// ErrGone reports a linked source file that was moved or changed.
	ErrGone = errors.New("source file gone")
	// ErrSource reports a linked source file that cannot be registered.
	ErrSource = errors.New("source file unavailable")
	// ErrBadURL reports a download URL that is not http(s).
	ErrBadURL = errors.New("invalid download url")
	// ErrCacheBusy reports a cache clear while uploads are still in progress.
	ErrCacheBusy = errors.New("cache busy")
	// ErrPathBusy reports a second download targeting a save path that already
	// has an active task.
	ErrPathBusy = errors.New("download path busy")
)

// BlobStore is the storage port implemented by the filestore repo. It keeps
// in-progress uploads in a staging area and completed content in a persistent
// content-addressed cache keyed by SHA-256.
type BlobStore interface {
	CreateUpload(uploadID string) error
	WriteUploadAt(uploadID string, offset int64, p []byte) error
	UploadSize(uploadID string) (int64, error)
	OpenUpload(uploadID string) (io.ReadSeekCloser, error)
	PromoteUpload(uploadID, hash string) (created bool, err error)
	DeleteUpload(uploadID string) error

	BlobSize(hash string) (int64, bool, error)
	OpenBlob(hash string) (io.ReadSeekCloser, error)
	BlobUsage() (int64, error)
	ClearBlobs() (int64, error)

	StatPath(path string) (int64, time.Time, bool, error)
	OpenPath(path string) (io.ReadSeekCloser, error)
	FreeSpace() (int64, error)
}

// UploadStatus is the state of one upload record. ReceivedChunks lists the
// indexes already stored; chunks may arrive in any order.
type UploadStatus struct {
	File
	Chunks         int64
	ChunkSize      int64
	ReceivedChunks []int64
}

type uploadSession struct {
	ID            string
	Hash          string
	Size          int64
	Received      []bool
	ReceivedCount int64
	Completing    bool
	Done          chan struct{}
	Records       map[string]*fileRecord
	LastActivity  time.Time
}

type fileRecord struct {
	File
	linked     bool
	source     string
	session    *uploadSession
	lastAccess time.Time
}

type contentKey struct {
	hash string
	size int64
}

// Service tracks uploading and ready files for the lifetime of the process.
// Completed blob bytes are kept by the store across restarts; records and
// upload sessions themselves are in memory.
type Service struct {
	mu             sync.Mutex
	store          BlobStore
	records        map[string]*fileRecord
	sessions       map[string]*uploadSession
	sessionsByHash map[contentKey]*uploadSession
	storedBytes    int64
	reservedBytes  int64
	now            func() time.Time
}

// New builds a Service and loads the persistent blob usage for cache stats.
func New(store BlobStore) (*Service, error) {
	usage, err := store.BlobUsage()
	if err != nil {
		return nil, fmt.Errorf("read blob usage: %w", err)
	}
	return &Service{
		store:          store,
		records:        make(map[string]*fileRecord),
		sessions:       make(map[string]*uploadSession),
		sessionsByHash: make(map[contentKey]*uploadSession),
		storedBytes:    usage,
		now:            time.Now,
	}, nil
}

func newID() (string, error) {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("%w: generate id: %v", ErrStorage, err)
	}
	return hex.EncodeToString(buf[:]), nil
}

func allChunks(count int64) []int64 {
	out := make([]int64, 0, count)
	for i := int64(0); i < count; i++ {
		out = append(out, i)
	}
	return out
}

func receivedChunks(received []bool) []int64 {
	out := make([]int64, 0)
	for i, ok := range received {
		if ok {
			out = append(out, int64(i))
		}
	}
	return out
}

func statusOf(rec *fileRecord) UploadStatus {
	chunks := domain.ChunkCount(rec.Size)
	status := UploadStatus{
		File:           rec.File,
		Chunks:         chunks,
		ChunkSize:      ChunkSize,
		ReceivedChunks: make([]int64, 0),
	}
	if rec.State == StateReady {
		status.ReceivedChunks = allChunks(chunks)
		return status
	}
	if rec.session != nil {
		status.ReceivedChunks = receivedChunks(rec.session.Received)
	}
	return status
}

func (s *Service) newRecordIDLocked() (string, error) {
	for {
		id, err := newID()
		if err != nil {
			return "", err
		}
		if _, exists := s.records[id]; !exists {
			return id, nil
		}
	}
}

func (s *Service) newSessionIDLocked() (string, error) {
	for {
		id, err := newID()
		if err != nil {
			return "", err
		}
		if _, exists := s.sessions[id]; !exists {
			return id, nil
		}
	}
}

// sweepIdleLocked frees upload sessions idle past uploadIdleTimeout (staging,
// bitmap and their records) and ready/linked records idle past recordIdleTimeout.
// Blobs stay in the persistent cache; only their in-memory records expire.
func (s *Service) sweepIdleLocked(now time.Time) {
	for id, session := range s.sessions {
		if session.Completing || now.Sub(session.LastActivity) < uploadIdleTimeout {
			continue
		}
		for recordID := range session.Records {
			delete(s.records, recordID)
		}
		if err := s.store.DeleteUpload(session.ID); err != nil {
			slog.Warn("chat: delete idle upload failed", "upload", session.ID, "err", err)
		}
		delete(s.sessions, id)
		key := contentKey{hash: session.Hash, size: session.Size}
		if s.sessionsByHash[key] == session {
			delete(s.sessionsByHash, key)
		}
		s.reservedBytes -= session.Size
	}
	for id, rec := range s.records {
		if rec.session != nil || now.Sub(rec.lastAccess) < recordIdleTimeout {
			continue
		}
		delete(s.records, id)
	}
}

func (s *Service) newReadyRecordLocked(name, mimeType string, size int64, hash string) (*fileRecord, error) {
	id, err := s.newRecordIDLocked()
	if err != nil {
		return nil, err
	}
	rec := &fileRecord{
		File: File{
			ID:      id,
			Name:    name,
			Mime:    mimeType,
			Size:    size,
			Hash:    hash,
			State:   StateReady,
			ModTime: s.now(),
		},
		lastAccess: s.now(),
	}
	s.records[id] = rec
	return rec, nil
}

func (s *Service) newUploadRecordLocked(session *uploadSession, name, mimeType string) (*fileRecord, error) {
	id, err := s.newRecordIDLocked()
	if err != nil {
		return nil, err
	}
	rec := &fileRecord{
		File: File{
			ID:    id,
			Name:  name,
			Mime:  mimeType,
			Size:  session.Size,
			Hash:  session.Hash,
			State: StateUploading,
		},
		session:    session,
		lastAccess: s.now(),
	}
	s.records[id] = rec
	session.Records[id] = rec
	return rec, nil
}

// Create registers a file record for content identified by SHA-256 + size.
// When completed content already exists it returns a ready record without
// copying bytes (秒传). When the same content is still uploading it attaches a
// new record to that upload session and reports the already received chunks.
func (s *Service) Create(rawName string, size int64, rawMime, hash string) (UploadStatus, error) {
	name, ok := domain.CleanName(rawName)
	if !ok {
		return UploadStatus{}, ErrBadRequest
	}
	if size < 0 {
		return UploadStatus{}, ErrBadRequest
	}
	mimeType, ok := domain.CleanMime(rawMime)
	if !ok {
		return UploadStatus{}, ErrBadRequest
	}
	if !domain.ValidHash(hash) {
		return UploadStatus{}, ErrBadRequest
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.sweepIdleLocked(now)

	blobSize, exists, err := s.store.BlobSize(hash)
	if err != nil {
		return UploadStatus{}, fmt.Errorf("%w: stat blob: %v", ErrStorage, err)
	}
	if exists {
		if blobSize != size {
			return UploadStatus{}, fmt.Errorf("%w: cached blob %s is %d bytes, request is %d", ErrStorage, hash, blobSize, size)
		}
		rec, err := s.newReadyRecordLocked(name, mimeType, size, hash)
		if err != nil {
			return UploadStatus{}, err
		}
		return statusOf(rec), nil
	}

	key := contentKey{hash: hash, size: size}
	if session, ok := s.sessionsByHash[key]; ok {
		session.LastActivity = now
		rec, err := s.newUploadRecordLocked(session, name, mimeType)
		if err != nil {
			return UploadStatus{}, err
		}
		return statusOf(rec), nil
	}

	free, err := s.store.FreeSpace()
	if err != nil {
		return UploadStatus{}, fmt.Errorf("%w: free space: %v", ErrStorage, err)
	}
	if s.reservedBytes > free || size > free-s.reservedBytes {
		return UploadStatus{}, ErrDiskFull
	}

	sessionID, err := s.newSessionIDLocked()
	if err != nil {
		return UploadStatus{}, err
	}
	chunks := domain.ChunkCount(size)
	if err := s.store.CreateUpload(sessionID); err != nil {
		return UploadStatus{}, fmt.Errorf("%w: create upload: %v", ErrStorage, err)
	}
	session := &uploadSession{
		ID:           sessionID,
		Hash:         hash,
		Size:         size,
		Received:     make([]bool, int(chunks)),
		Records:      make(map[string]*fileRecord),
		LastActivity: now,
	}
	rec, err := s.newUploadRecordLocked(session, name, mimeType)
	if err != nil {
		if deleteErr := s.store.DeleteUpload(sessionID); deleteErr != nil {
			return UploadStatus{}, errors.Join(err, fmt.Errorf("%w: delete upload: %v", ErrStorage, deleteErr))
		}
		return UploadStatus{}, err
	}
	s.sessions[sessionID] = session
	s.sessionsByHash[key] = session
	s.reservedBytes += size
	return statusOf(rec), nil
}

// Status returns the current upload state of a recorded file.
func (s *Service) Status(id string) (UploadStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.sweepIdleLocked(now)
	rec, ok := s.records[id]
	if !ok || rec.linked {
		return UploadStatus{}, ErrUploadNotFound
	}
	rec.lastAccess = now
	return statusOf(rec), nil
}

// WriteChunk stores one chunk at its fixed offset. Chunks may arrive in any
// order; a repeated chunk is a no-op and returns success. Writes to an already
// ready file are also accepted as no-ops so retries after shared promotion do
// not fail.
func (s *Service) WriteChunk(id string, index int64, data []byte) (UploadStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.sweepIdleLocked(now)
	rec, ok := s.records[id]
	if !ok || rec.linked {
		return UploadStatus{}, ErrUploadNotFound
	}
	chunks := domain.ChunkCount(rec.Size)
	if index < 0 || index >= chunks {
		return UploadStatus{}, ErrBadRequest
	}
	if rec.State == StateReady {
		rec.lastAccess = now
		return statusOf(rec), nil
	}
	session := rec.session
	if session == nil {
		return UploadStatus{}, fmt.Errorf("%w: missing upload session", ErrStorage)
	}
	if session.Received[int(index)] {
		rec.lastAccess = now
		session.LastActivity = now
		return statusOf(rec), nil
	}
	expected, ok := domain.ChunkLength(rec.Size, index)
	if !ok {
		return UploadStatus{}, ErrBadRequest
	}
	if int64(len(data)) != expected {
		return UploadStatus{}, ErrChunkSize
	}
	rec.lastAccess = now
	session.LastActivity = now
	if err := s.store.WriteUploadAt(session.ID, index*ChunkSize, data); err != nil {
		return UploadStatus{}, fmt.Errorf("%w: write chunk: %v", ErrStorage, err)
	}
	session.Received[int(index)] = true
	session.ReceivedCount++
	return statusOf(rec), nil
}

// hashStagedFile hashes the full file for small uploads, or only the sampled
// ranges for large uploads. Both sides use the same domain-separated preamble
// and range plan for the sampled digest.
func hashStagedFile(reader io.ReadSeeker, size int64) (string, error) {
	hasher := sha256.New()
	if domain.UsesSampledHash(size) {
		if _, err := hasher.Write(domain.SampledHashPreamble(size)); err != nil {
			return "", err
		}
		for _, span := range domain.SampleHashRanges(size) {
			if _, err := reader.Seek(span.Offset, io.SeekStart); err != nil {
				return "", err
			}
			if _, err := io.CopyN(hasher, reader, span.Length); err != nil {
				return "", err
			}
		}
	} else if _, err := io.Copy(hasher, reader); err != nil {
		return "", err
	}
	return hex.EncodeToString(hasher.Sum(nil)), nil
}

// hashUpload verifies a staging file with the same digest rule the browser used
// (full SHA-256 at or below the threshold, sampled SHA-256 above it).
func (s *Service) hashUpload(uploadID string, size int64, expected string) error {
	reader, err := s.store.OpenUpload(uploadID)
	if err != nil {
		return fmt.Errorf("%w: open upload: %v", ErrStorage, err)
	}
	digest, hashErr := hashStagedFile(reader, size)
	closeErr := reader.Close()
	if hashErr != nil {
		if closeErr != nil {
			return errors.Join(fmt.Errorf("%w: read upload: %v", ErrStorage, hashErr), fmt.Errorf("%w: close upload: %v", ErrStorage, closeErr))
		}
		return fmt.Errorf("%w: read upload: %v", ErrStorage, hashErr)
	}
	if closeErr != nil {
		return fmt.Errorf("%w: close upload: %v", ErrStorage, closeErr)
	}
	if digest != expected {
		return ErrHashMismatch
	}
	return nil
}

// Complete verifies all chunks, checks the full or sampled SHA-256 on the
// server and promotes the staged bytes into the persistent blob cache. Every
// record sharing the upload session becomes ready together. Concurrent callers
// wait for the one verification in flight and then see the ready state.
func (s *Service) Complete(id string) (File, error) {
	for {
		s.mu.Lock()
		now := s.now()
		s.sweepIdleLocked(now)
		rec, ok := s.records[id]
		if !ok || rec.linked {
			s.mu.Unlock()
			return File{}, ErrUploadNotFound
		}
		if rec.State == StateReady {
			rec.lastAccess = now
			file := rec.File
			s.mu.Unlock()
			return file, nil
		}
		session := rec.session
		if session == nil {
			s.mu.Unlock()
			return File{}, fmt.Errorf("%w: missing upload session", ErrStorage)
		}
		if session.Completing {
			done := session.Done
			s.mu.Unlock()
			<-done
			continue
		}
		if session.ReceivedCount != int64(len(session.Received)) {
			s.mu.Unlock()
			return File{}, ErrIncomplete
		}
		actual, err := s.store.UploadSize(session.ID)
		if err != nil {
			s.mu.Unlock()
			return File{}, fmt.Errorf("%w: stat upload: %v", ErrStorage, err)
		}
		if actual != session.Size {
			s.mu.Unlock()
			return File{}, ErrIncomplete
		}
		expectedHash := session.Hash
		uploadID := session.ID
		size := session.Size
		done := make(chan struct{})
		session.Completing = true
		session.Done = done
		session.LastActivity = now
		s.mu.Unlock()

		verifyErr := s.hashUpload(uploadID, size, expectedHash)
		created := false
		if verifyErr == nil {
			created, verifyErr = s.store.PromoteUpload(uploadID, expectedHash)
			if verifyErr != nil {
				verifyErr = fmt.Errorf("%w: promote upload: %v", ErrStorage, verifyErr)
			}
		}

		s.mu.Lock()
		current, ok := s.sessions[uploadID]
		if !ok {
			close(done)
			s.mu.Unlock()
			return File{}, fmt.Errorf("%w: upload session disappeared", ErrStorage)
		}
		current.Completing = false
		current.Done = nil
		current.LastActivity = s.now()
		if verifyErr != nil {
			if len(current.Records) == 0 {
				// 所有记录在校验期间被取消：清掉这个再也没人引用的上传会话。
				delete(s.sessions, uploadID)
				key := contentKey{hash: current.Hash, size: current.Size}
				if s.sessionsByHash[key] == current {
					delete(s.sessionsByHash, key)
				}
				s.reservedBytes -= current.Size
				if err := s.store.DeleteUpload(uploadID); err != nil {
					verifyErr = errors.Join(verifyErr, fmt.Errorf("%w: delete upload: %v", ErrStorage, err))
				}
			}
			close(done)
			s.mu.Unlock()
			return File{}, verifyErr
		}
		if created {
			s.storedBytes += current.Size
		}
		s.reservedBytes -= current.Size
		now = s.now()
		for _, shared := range current.Records {
			shared.State = StateReady
			shared.ModTime = now
			shared.Hash = current.Hash
			shared.session = nil
			shared.lastAccess = now
		}
		delete(s.sessions, uploadID)
		key := contentKey{hash: current.Hash, size: current.Size}
		if s.sessionsByHash[key] == current {
			delete(s.sessionsByHash, key)
		}
		result := rec.File
		result.State = StateReady
		result.ModTime = now
		result.Hash = current.Hash
		close(done)
		s.mu.Unlock()
		return result, nil
	}
}

// Cancel forgets one file record. Removing an in-progress record deletes its
// staging upload when no record still references it. Removing a ready record
// leaves the persistent blob cache for instant sharing.
func (s *Service) Cancel(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.sweepIdleLocked(now)
	rec, ok := s.records[id]
	if !ok {
		return ErrUploadNotFound
	}
	if rec.linked {
		delete(s.records, id)
		return nil
	}
	if rec.session != nil {
		session := rec.session
		delete(session.Records, rec.ID)
		delete(s.records, rec.ID)
		if len(session.Records) > 0 {
			session.LastActivity = now
		}
		if len(session.Records) == 0 && !session.Completing {
			err := s.store.DeleteUpload(session.ID)
			delete(s.sessions, session.ID)
			key := contentKey{hash: session.Hash, size: session.Size}
			if s.sessionsByHash[key] == session {
				delete(s.sessionsByHash, key)
			}
			s.reservedBytes -= session.Size
			if err != nil {
				return fmt.Errorf("%w: delete upload: %v", ErrStorage, err)
			}
		}
		return nil
	}
	delete(s.records, id)
	return nil
}

// CacheUsage reports the bytes held by the persistent blob cache.
func (s *Service) CacheUsage() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sweepIdleLocked(s.now())
	return s.storedBytes
}

// ClearCache deletes every persistent blob. Ready records that referenced
// cached blobs stop being downloadable; callers must warn the user. It refuses
// while upload sessions are still active.
func (s *Service) ClearCache() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sweepIdleLocked(s.now())
	if len(s.sessions) > 0 {
		return 0, ErrCacheBusy
	}
	freed, err := s.store.ClearBlobs()
	usage, usageErr := s.store.BlobUsage()
	if usageErr != nil {
		if err == nil {
			err = fmt.Errorf("read blob usage: %w", usageErr)
		}
	} else {
		s.storedBytes = usage
	}
	if err != nil {
		return 0, fmt.Errorf("%w: clear cache: %v", ErrStorage, err)
	}
	return freed, nil
}

// RegisterLinked exposes an existing local file (chosen in the Wails window)
// without copying its bytes.
func (s *Service) RegisterLinked(path string) (File, error) {
	size, modTime, regular, err := s.store.StatPath(path)
	if err != nil || !regular {
		return File{}, fmt.Errorf("%w: %s", ErrSource, path)
	}
	name, ok := domain.CleanName(filepath.Base(path))
	if !ok {
		return File{}, ErrBadRequest
	}
	mimeType, ok := domain.CleanMime(mime.TypeByExtension(strings.ToLower(filepath.Ext(path))))
	if !ok {
		mimeType = domain.DefaultMime
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.sweepIdleLocked(now)
	id, err := s.newRecordIDLocked()
	if err != nil {
		return File{}, err
	}
	rec := &fileRecord{
		File: File{
			ID:      id,
			Name:    name,
			Mime:    mimeType,
			Size:    size,
			State:   StateReady,
			ModTime: modTime,
		},
		linked:     true,
		source:     path,
		lastAccess: now,
	}
	s.records[id] = rec
	return rec.File, nil
}

// ReadyFile returns a ready file's metadata for the WS broadcast.
func (s *Service) ReadyFile(id string) (File, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.sweepIdleLocked(now)
	rec, ok := s.records[id]
	if !ok || rec.State != StateReady {
		return File{}, ErrNotFound
	}
	rec.lastAccess = now
	return rec.File, nil
}

// OpenedFile is a ready file opened for reading. The caller closes Reader.
type OpenedFile struct {
	File
	Reader io.ReadSeekCloser
}

// Open opens a ready file for download. Uploaded files read the persistent
// blob identified by hash; linked source files are checked against the size
// and modification time recorded at registration.
func (s *Service) Open(id string) (OpenedFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.sweepIdleLocked(now)
	rec, ok := s.records[id]
	if !ok || rec.State != StateReady {
		return OpenedFile{}, ErrNotFound
	}
	if rec.linked {
		size, modTime, regular, err := s.store.StatPath(rec.source)
		if err != nil || !regular || size != rec.Size || !modTime.Equal(rec.ModTime) {
			return OpenedFile{}, ErrGone
		}
		reader, err := s.store.OpenPath(rec.source)
		if err != nil {
			return OpenedFile{}, ErrGone
		}
		rec.lastAccess = now
		return OpenedFile{File: rec.File, Reader: reader}, nil
	}
	reader, err := s.store.OpenBlob(rec.Hash)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return OpenedFile{}, ErrNotFound
		}
		return OpenedFile{}, fmt.Errorf("%w: open blob: %v", ErrStorage, err)
	}
	rec.lastAccess = now
	return OpenedFile{File: rec.File, Reader: reader}, nil
}
