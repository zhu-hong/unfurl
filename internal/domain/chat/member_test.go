package chat

import (
	"strings"
	"testing"
)

func TestValidName(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want bool
	}{
		{"plain", "张三", true},
		{"trimmed", "  张三  ", true},
		{"single rune", "A", true},
		{"24 runes", strings.Repeat("字", 24), true},
		{"25 runes", strings.Repeat("字", 25), false},
		{"emoji counts once", "🙂", true},
		{"empty", "", false},
		{"spaces", "   ", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ValidName(c.in); got != c.want {
				t.Fatalf("ValidName(%q) = %v, want %v", c.in, got, c.want)
			}
		})
	}
}

func TestValidID(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want bool
	}{
		{"uuid", "0f8fad5b-d9cb-469f-a165-70867728950e", true},
		{"short", "abc1234", false},
		{"8 chars", "abcdefgh", true},
		{"64 chars", strings.Repeat("a", 64), true},
		{"65 chars", strings.Repeat("a", 65), false},
		{"underscore", "abcdefg_h", false},
		{"chinese", "身份标识身份", false},
		{"space", "abcdefg h", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ValidID(c.in); got != c.want {
				t.Fatalf("ValidID(%q) = %v, want %v", c.in, got, c.want)
			}
		})
	}
}
