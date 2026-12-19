// Package filestore keeps shared chat content. Completed blobs live in a
// persistent content-addressed directory; in-progress uploads live in a
// per-process staging directory that is cleaned when the process exits.
package filestore

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"
)

const (
	blobsDirName   = "blobs"
	stagingDirName = "staging"
	blobNameLength = 64
)

// Store owns the persistent blob directory and one staging instance directory.
type Store struct {
	root        string
	blobsDir    string
	stagingRoot string
	dir         string
	instanceID  string
}

// NewInstance prepares the persistent blob directory and a fresh staging
// directory. It never deletes completed blobs or other instances.
func NewInstance(root string) (*Store, error) {
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, fmt.Errorf("create file store root: %w", err)
	}
	blobsDir := filepath.Join(root, blobsDirName)
	stagingRoot := filepath.Join(root, stagingDirName)
	if err := os.MkdirAll(blobsDir, 0o700); err != nil {
		return nil, fmt.Errorf("create blob dir: %w", err)
	}
	if err := os.MkdirAll(stagingRoot, 0o700); err != nil {
		return nil, fmt.Errorf("create staging root: %w", err)
	}
	id, err := newInstanceID()
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(stagingRoot, id)
	if err := os.Mkdir(dir, 0o700); err != nil {
		return nil, fmt.Errorf("create staging instance dir: %w", err)
	}
	return &Store{
		root:        root,
		blobsDir:    blobsDir,
		stagingRoot: stagingRoot,
		dir:         dir,
		instanceID:  id,
	}, nil
}

func newInstanceID() (string, error) {
	var buf [16]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("generate instance id: %w", err)
	}
	return hex.EncodeToString(buf[:]), nil
}

func isLowerHex(value string, length int) bool {
	if len(value) != length {
		return false
	}
	for i := 0; i < len(value); i++ {
		c := value[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

func isInstanceID(name string) bool {
	return isLowerHex(name, 32)
}

func isBlobName(name string) bool {
	return isLowerHex(name, blobNameLength)
}

func (s *Store) uploadPath(uploadID string) string {
	return filepath.Join(s.dir, uploadID)
}

func (s *Store) blobPath(hash string) string {
	return filepath.Join(s.blobsDir, hash)
}

// CreateUpload makes an empty staging file for one upload session.
func (s *Store) CreateUpload(uploadID string) error {
	f, err := os.OpenFile(s.uploadPath(uploadID), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	return f.Close()
}

// WriteUploadAt writes p into the staging file at offset, growing it as needed.
func (s *Store) WriteUploadAt(uploadID string, offset int64, p []byte) error {
	if offset < 0 {
		return fmt.Errorf("negative write offset %d", offset)
	}
	f, err := os.OpenFile(s.uploadPath(uploadID), os.O_WRONLY, 0)
	if err != nil {
		return err
	}
	if _, err := f.WriteAt(p, offset); err != nil {
		return errors.Join(err, f.Close())
	}
	return f.Close()
}

// UploadSize returns the actual byte length of a staging upload.
func (s *Store) UploadSize(uploadID string) (int64, error) {
	info, err := os.Stat(s.uploadPath(uploadID))
	if err != nil {
		return 0, err
	}
	return info.Size(), nil
}

// OpenUpload opens a staging file for reading, used to verify its hash.
func (s *Store) OpenUpload(uploadID string) (io.ReadSeekCloser, error) {
	return os.Open(s.uploadPath(uploadID))
}

// DeleteUpload removes one staging file. A missing file is not an error.
func (s *Store) DeleteUpload(uploadID string) error {
	if err := os.Remove(s.uploadPath(uploadID)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// PromoteUpload moves a verified upload into the persistent blob directory.
// When an identical-size blob already exists for hash it is kept and the
// staging file is discarded, so created reports whether a new blob appeared.
func (s *Store) PromoteUpload(uploadID, hash string) (bool, error) {
	src := s.uploadPath(uploadID)
	dst := s.blobPath(hash)
	if info, err := os.Stat(dst); err == nil {
		srcInfo, statErr := os.Stat(src)
		if statErr != nil {
			return false, statErr
		}
		if info.Size() != srcInfo.Size() {
			return false, fmt.Errorf("blob %s size %d does not match upload size %d", hash, info.Size(), srcInfo.Size())
		}
		if err := s.DeleteUpload(uploadID); err != nil {
			return false, err
		}
		return false, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return false, err
	}
	if err := os.Rename(src, dst); err != nil {
		return false, err
	}
	return true, nil
}

// BlobSize reports whether a completed blob exists and how large it is.
func (s *Store) BlobSize(hash string) (int64, bool, error) {
	info, err := os.Stat(s.blobPath(hash))
	if errors.Is(err, os.ErrNotExist) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	if !info.Mode().IsRegular() {
		return 0, false, fmt.Errorf("blob %s is not a regular file", hash)
	}
	return info.Size(), true, nil
}

// OpenBlob opens a completed blob for reading.
func (s *Store) OpenBlob(hash string) (io.ReadSeekCloser, error) {
	return os.Open(s.blobPath(hash))
}

// BlobUsage sums the sizes of every completed blob, for the cache usage
// display at startup. Files that are not valid blob names are left alone and not counted.
func (s *Store) BlobUsage() (int64, error) {
	entries, err := os.ReadDir(s.blobsDir)
	if err != nil {
		return 0, err
	}
	var total int64
	for _, entry := range entries {
		if entry.IsDir() || !isBlobName(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return 0, err
		}
		total += info.Size()
	}
	return total, nil
}

// ClearBlobs deletes every completed blob and returns the freed byte count.
// Files that are not valid blob names are left alone.
func (s *Store) ClearBlobs() (int64, error) {
	entries, err := os.ReadDir(s.blobsDir)
	if err != nil {
		return 0, err
	}
	var freed int64
	var errs []error
	for _, entry := range entries {
		if entry.IsDir() || !isBlobName(entry.Name()) {
			continue
		}
		if info, err := entry.Info(); err == nil {
			freed += info.Size()
		}
		if err := os.Remove(filepath.Join(s.blobsDir, entry.Name())); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	return freed, errors.Join(errs...)
}

// StatPath inspects a file outside the store, for Wails-linked source files.
func (s *Store) StatPath(path string) (int64, time.Time, bool, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, time.Time{}, false, err
	}
	return info.Size(), info.ModTime(), info.Mode().IsRegular(), nil
}

// OpenPath opens an external source file for reading.
func (s *Store) OpenPath(path string) (io.ReadSeekCloser, error) {
	return os.Open(path)
}

// FreeSpace reports the bytes available on the filesystem holding the store.
func (s *Store) FreeSpace() (int64, error) {
	return freeSpace(s.root)
}

// RemoveOtherInstances deletes stale staging directories of other instances
// and legacy instance directories from the previous layout. Persistent blobs
// are never touched. It should run only after this process owns the HTTP port.
func (s *Store) RemoveOtherInstances() error {
	var errs []error
	entries, err := os.ReadDir(s.stagingRoot)
	if err != nil {
		errs = append(errs, fmt.Errorf("read staging root: %w", err))
	} else {
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() && name != s.instanceID && isInstanceID(name) {
				if err := os.RemoveAll(filepath.Join(s.stagingRoot, name)); err != nil {
					errs = append(errs, err)
				}
			}
		}
	}
	legacy, err := os.ReadDir(s.root)
	if err != nil {
		errs = append(errs, fmt.Errorf("read file store root: %w", err))
	} else {
		for _, entry := range legacy {
			name := entry.Name()
			if entry.IsDir() && name != blobsDirName && name != stagingDirName && isInstanceID(name) {
				if err := os.RemoveAll(filepath.Join(s.root, name)); err != nil {
					errs = append(errs, err)
				}
			}
		}
	}
	return errors.Join(errs...)
}

// RemoveInstance deletes this instance's staging directory. Completed blobs
// stay in the persistent cache. Calling it twice is fine.
func (s *Store) RemoveInstance() error {
	if err := os.RemoveAll(s.dir); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
