// Package chat holds the chat room's domain types and the rules its inputs
// must satisfy. It has no IO and knows nothing about WebSockets.
package chat

import (
	"strings"
	"unicode/utf8"
)

// Member is one participant of the room, as the rest of the application sees it.
type Member struct {
	ID   string
	Name string
}

const (
	minIDLen   = 8
	maxIDLen   = 64
	maxNameLen = 24
)

// ValidName reports whether name is an acceptable display name: non-empty
// after trimming, and at most 24 runes. Runes, not bytes: a three-character
// Chinese name is three, not nine.
func ValidName(name string) bool {
	n := utf8.RuneCountInString(strings.TrimSpace(name))
	return n >= 1 && n <= maxNameLen
}

// ValidID reports whether id is an acceptable identity: 8 to 64 characters,
// each of them a letter, a digit or a hyphen. The frontend generates it, so
// this only rejects values that cannot be an id, never rewrites them.
func ValidID(id string) bool {
	if len(id) < minIDLen || len(id) > maxIDLen {
		return false
	}
	for i := 0; i < len(id); i++ {
		b := id[i]
		switch {
		case b >= 'a' && b <= 'z':
		case b >= 'A' && b <= 'Z':
		case b >= '0' && b <= '9':
		case b == '-':
		default:
			return false
		}
	}
	return true
}
