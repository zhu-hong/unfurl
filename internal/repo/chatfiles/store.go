// Package chatfiles stores uploaded chat files in a temporary directory for
// the lifetime of the process. Nothing survives a restart.
package chatfiles

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
)

// ErrNotFound reports an id that was never stored or was cleared.
var ErrNotFound = errors.New("chat file not found")

// File is one stored upload.
type File struct {
	ID   string
	Name string
	Mime string
	Size int64
	Path string
}

// Store keeps uploads in a temp directory. All methods are safe for
// concurrent use.
type Store struct {
	mu    sync.Mutex
	dir   string
	files map[string]File
}

// NewTemp creates a store in a fresh system temp directory.
func NewTemp() (*Store, error) {
	dir, err := os.MkdirTemp("", "unfurl-chat-")
	if err != nil {
		return nil, fmt.Errorf("create chat file dir: %w", err)
	}
	return &Store{dir: dir, files: make(map[string]File)}, nil
}

// Save stores one upload under a generated id and returns its metadata.
func (s *Store) Save(name, mime string, r io.Reader) (File, error) {
	id, err := newID()
	if err != nil {
		return File{}, err
	}
	return s.put(id, name, mime, r)
}

// Put stores data under a caller-chosen id. Tests use it to pin a known id.
func (s *Store) Put(id, name, mime string, data []byte) (File, error) {
	return s.put(id, name, mime, bytes.NewReader(data))
}

func (s *Store) put(id, name, mime string, r io.Reader) (File, error) {
	if name == "" {
		name = "file"
	}

	path := filepath.Join(s.dir, id)
	handle, err := os.Create(path)
	if err != nil {
		return File{}, fmt.Errorf("create chat file: %w", err)
	}

	size, copyErr := io.Copy(handle, r)
	closeErr := handle.Close()

	if copyErr != nil {
		_ = os.Remove(path)
		return File{}, fmt.Errorf("write chat file: %w", copyErr)
	}
	if closeErr != nil {
		_ = os.Remove(path)
		return File{}, fmt.Errorf("close chat file: %w", closeErr)
	}

	file := File{ID: id, Name: name, Mime: mime, Size: size, Path: path}
	s.mu.Lock()
	s.files[id] = file
	s.mu.Unlock()
	return file, nil
}

// Get returns the metadata for id.
func (s *Store) Get(id string) (File, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	file, ok := s.files[id]
	return file, ok
}

// Close removes the temp directory and forgets every file.
func (s *Store) Close() error {
	s.mu.Lock()
	s.files = make(map[string]File)
	dir := s.dir
	s.mu.Unlock()
	return os.RemoveAll(dir)
}

func newID() (string, error) {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("generate chat file id: %w", err)
	}
	return hex.EncodeToString(buf[:]), nil
}
