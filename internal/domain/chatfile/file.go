// Package chatfile holds the rules for files shared in the chat room: ids,
// names, mime types and chunk boundary arithmetic. It does no IO.
package chatfile

import (
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	// ChunkSize is the size of every uploaded chunk except the last one.
	ChunkSize int64 = 16 << 20
	// DefaultMime is used when the caller sends no mime type.
	DefaultMime = "application/octet-stream"

	maxNameRunes = 255
	maxMimeRunes = 100
)

// State is the lifecycle state of a file.
type State string

const (
	StateUploading State = "uploading"
	StateReady     State = "ready"
)

// File describes one file known to the file service. It never carries bytes.
type File struct {
	ID      string
	Name    string
	Mime    string
	Size    int64
	Hash    string
	State   State
	ModTime time.Time
}

func validLowerHex(value string, length int) bool {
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

// ValidID reports whether id is a 32-character lowercase hexadecimal id.
func ValidID(id string) bool {
	return validLowerHex(id, 32)
}

// ValidHash reports whether hash is a 64-character lowercase SHA-256 hex digest.
func ValidHash(hash string) bool {
	return validLowerHex(hash, 64)
}

// CleanName trims raw and validates the display name: 1-255 characters,
// without path separators, NUL or control characters.
func CleanName(raw string) (string, bool) {
	name := strings.TrimSpace(raw)
	if name == "" || utf8.RuneCountInString(name) > maxNameRunes {
		return "", false
	}
	for _, r := range name {
		if r == '/' || r == '\\' || r == 0 || unicode.IsControl(r) {
			return "", false
		}
	}
	return name, true
}

// CleanMime trims raw and validates the mime type. An empty value becomes
// DefaultMime.
func CleanMime(raw string) (string, bool) {
	mimeType := strings.TrimSpace(raw)
	if mimeType == "" {
		return DefaultMime, true
	}
	if utf8.RuneCountInString(mimeType) > maxMimeRunes {
		return "", false
	}
	for _, r := range mimeType {
		if r == 0 || unicode.IsControl(r) {
			return "", false
		}
	}
	return mimeType, true
}

// ChunkCount is the number of chunks needed to upload a file of size bytes.
func ChunkCount(size int64) int64 {
	if size <= 0 {
		return 0
	}
	return (size-1)/ChunkSize + 1
}

// ChunkLength returns the exact byte length of chunk index. The last chunk
// may be shorter than ChunkSize.
func ChunkLength(size, index int64) (int64, bool) {
	if size < 0 || index < 0 {
		return 0, false
	}
	if index >= ChunkCount(size) {
		return 0, false
	}
	remaining := size - index*ChunkSize
	if remaining < ChunkSize {
		return remaining, true
	}
	return ChunkSize, true
}
