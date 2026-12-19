package chatfile

import (
	"strings"
	"testing"
)

func TestValidID(t *testing.T) {
	valid := "0123456789abcdef0123456789abcdef"
	if !ValidID(valid) {
		t.Fatalf("ValidID(%q) = false, want true", valid)
	}
	for _, id := range []string{
		"",
		"0123456789abcdef",
		strings.ToUpper(valid),
		valid + "0",
		strings.Repeat("g", 32),
		"0123456789abcdef0123456789abcde-",
	} {
		if ValidID(id) {
			t.Errorf("ValidID(%q) = true, want false", id)
		}
	}
}

func TestCleanName(t *testing.T) {
	cases := []struct {
		raw  string
		want string
		ok   bool
	}{
		{"  截图.png  ", "截图.png", true},
		{"", "", false},
		{"   ", "", false},
		{strings.Repeat("字", 255), strings.Repeat("字", 255), true},
		{strings.Repeat("字", 256), "", false},
		{"a/b", "", false},
		{"a\\b", "", false},
		{"a\x00b", "", false},
		{"a\nb", "", false},
	}
	for _, tc := range cases {
		got, ok := CleanName(tc.raw)
		if got != tc.want || ok != tc.ok {
			t.Errorf("CleanName(%q) = (%q, %v), want (%q, %v)", tc.raw, got, ok, tc.want, tc.ok)
		}
	}
}

func TestCleanMime(t *testing.T) {
	if got, ok := CleanMime("  "); !ok || got != DefaultMime {
		t.Fatalf("CleanMime(blank) = (%q, %v), want (%q, true)", got, ok, DefaultMime)
	}
	if got, ok := CleanMime(" image/png "); !ok || got != "image/png" {
		t.Fatalf("CleanMime = (%q, %v)", got, ok)
	}
	if _, ok := CleanMime(strings.Repeat("a", 101)); ok {
		t.Fatal("mime longer than 100 characters accepted")
	}
	if _, ok := CleanMime("text/plain\x00"); ok {
		t.Fatal("mime with NUL accepted")
	}
	if _, ok := CleanMime("text/plain\rX"); ok {
		t.Fatal("mime with CR accepted")
	}
}

func TestChunkCountAndLength(t *testing.T) {
	cases := []struct {
		size   int64
		chunks int64
	}{
		{0, 0},
		{1, 1},
		{ChunkSize, 1},
		{ChunkSize + 1, 2},
		{2 * ChunkSize, 2},
	}
	for _, tc := range cases {
		if got := ChunkCount(tc.size); got != tc.chunks {
			t.Errorf("ChunkCount(%d) = %d, want %d", tc.size, got, tc.chunks)
		}
		for i := int64(0); i < tc.chunks; i++ {
			length, ok := ChunkLength(tc.size, i)
			if !ok || length <= 0 || length > ChunkSize {
				t.Errorf("ChunkLength(%d, %d) = (%d, %v)", tc.size, i, length, ok)
			}
		}
	}
	if length, ok := ChunkLength(ChunkSize+5, 0); !ok || length != ChunkSize {
		t.Fatalf("first chunk length = (%d, %v)", length, ok)
	}
	if length, ok := ChunkLength(ChunkSize+5, 1); !ok || length != 5 {
		t.Fatalf("last chunk length = (%d, %v)", length, ok)
	}
	if _, ok := ChunkLength(0, 0); ok {
		t.Fatal("0-byte file reported a chunk")
	}
	if _, ok := ChunkLength(10, 1); ok {
		t.Fatal("out-of-range chunk accepted")
	}
	if _, ok := ChunkLength(10, -1); ok {
		t.Fatal("negative chunk accepted")
	}
}

func TestValidHash(t *testing.T) {
	valid := strings.Repeat("0123456789abcdef", 4)
	if !ValidHash(valid) {
		t.Fatalf("ValidHash(64 hex) = false, want true")
	}
	for _, hash := range []string{
		"",
		strings.Repeat("a", 63),
		strings.Repeat("a", 65),
		strings.Repeat("A", 64),
		strings.Repeat("g", 64),
		strings.Repeat("a", 64) + "-",
	} {
		if ValidHash(hash) {
			t.Errorf("ValidHash(%q) = true, want false", hash)
		}
	}
}
