package trackpad

import (
	"math"
	"strings"
	"testing"
	"unicode/utf16"
)

func TestValidateMoveAndScrollDeltas(t *testing.T) {
	for _, typ := range []CommandType{CommandMove, CommandScroll} {
		if err := Validate(Command{Type: typ, DX: 4096, DY: -4096}); err != nil {
			t.Fatalf("%s at the limit: %v", typ, err)
		}
		for _, delta := range []float64{math.NaN(), math.Inf(1), math.Inf(-1), 4097, -4097} {
			if err := Validate(Command{Type: typ, DX: delta}); err == nil {
				t.Errorf("%s accepted delta %v", typ, delta)
			}
		}
		if err := Validate(Command{Type: typ, Button: ButtonLeft}); err == nil {
			t.Errorf("%s accepted a button", typ)
		}
		if err := Validate(Command{Type: typ, Text: "x"}); err == nil {
			t.Errorf("%s accepted text", typ)
		}
		if err := Validate(Command{Type: typ, Key: "enter"}); err == nil {
			t.Errorf("%s accepted a key", typ)
		}
	}
}

func TestValidateZoom(t *testing.T) {
	if err := Validate(Command{Type: CommandZoom, DY: 4096}); err != nil {
		t.Fatalf("zoom at the limit: %v", err)
	}
	if err := Validate(Command{Type: CommandZoom, DY: -4096}); err != nil {
		t.Fatalf("negative zoom at the limit: %v", err)
	}
	for _, delta := range []float64{math.NaN(), math.Inf(1), math.Inf(-1), 4097, -4097} {
		if err := Validate(Command{Type: CommandZoom, DY: delta}); err == nil {
			t.Errorf("zoom accepted delta %v", delta)
		}
	}
	if err := Validate(Command{Type: CommandZoom, DY: 1, DX: 1}); err == nil {
		t.Error("zoom accepted a horizontal delta")
	}
	if err := Validate(Command{Type: CommandZoom, DY: 1, Button: ButtonLeft}); err == nil {
		t.Error("zoom accepted a button")
	}
	if err := Validate(Command{Type: CommandZoom, DY: 1, Text: "x"}); err == nil {
		t.Error("zoom accepted text")
	}
	if err := Validate(Command{Type: CommandZoom, DY: 1, Key: "enter"}); err == nil {
		t.Error("zoom accepted a key")
	}
}

func TestValidateButtons(t *testing.T) {
	for _, typ := range []CommandType{CommandClick, CommandDown, CommandUp} {
		for _, button := range []Button{ButtonLeft, ButtonRight, ButtonMiddle} {
			if err := Validate(Command{Type: typ, Button: button}); err != nil {
				t.Fatalf("%s %s: %v", typ, button, err)
			}
		}
		if err := Validate(Command{Type: typ, Button: "side"}); err == nil {
			t.Errorf("%s accepted an unknown button", typ)
		}
		if err := Validate(Command{Type: typ, Button: ButtonLeft, Text: "x"}); err == nil {
			t.Errorf("%s accepted text", typ)
		}
		if err := Validate(Command{Type: typ, Button: ButtonLeft, DX: 1}); err == nil {
			t.Errorf("%s accepted a delta", typ)
		}
	}
}

func TestValidateText(t *testing.T) {
	if err := Validate(Command{Type: CommandText, Text: "你好"}); err != nil {
		t.Fatalf("valid text: %v", err)
	}
	if got := UTF16Length("你好"); got != 2 {
		t.Fatalf("UTF16Length(你好) = %d, want 2", got)
	}
	if got := UTF16Length("😀"); got != 2 {
		t.Fatalf("UTF16Length(😀) = %d, want 2", got)
	}
	if got := UTF16Length("👨‍👩‍👧‍👦"); got != 11 {
		t.Fatalf("UTF16Length(family) = %d, want 11", got)
	}

	for _, text := range []string{"", "a\x00b", strings.Repeat("a", 2001)} {
		if err := Validate(Command{Type: CommandText, Text: text}); err == nil {
			t.Errorf("accepted text %q", text)
		}
	}
	if err := Validate(Command{Type: CommandText, Text: strings.Repeat("a", 2000)}); err != nil {
		t.Errorf("2000 units rejected: %v", err)
	}
	if err := Validate(Command{Type: CommandText, Text: "x", Button: ButtonLeft}); err == nil {
		t.Errorf("text accepted a button")
	}
}

func TestValidateKey(t *testing.T) {
	if err := Validate(Command{Type: CommandKey, Key: "enter"}); err != nil {
		t.Fatalf("enter: %v", err)
	}
	if err := Validate(Command{Type: CommandKey, Key: "backspace"}); err != nil {
		t.Fatalf("backspace: %v", err)
	}
	if err := Validate(Command{Type: CommandKey, Key: "escape"}); err == nil {
		t.Fatal("accepted an unsupported key")
	}
	if err := Validate(Command{Type: CommandKey, Key: "enter", Text: "x"}); err == nil {
		t.Fatal("key accepted text")
	}
	if err := Validate(Command{Type: "unknown"}); err == nil {
		t.Fatal("accepted an unknown command")
	}
}

func TestSplitTextKeepsGraphemeClusters(t *testing.T) {
	family := "👨‍👩‍👧‍👦"
	chunks := SplitText("ab"+family, 12)
	if len(chunks) != 2 {
		t.Fatalf("chunks = %d, want 2", len(chunks))
	}
	if got := string(utf16.Decode(chunks[0])); got != "ab" {
		t.Fatalf("first chunk = %q", got)
	}
	if got := string(utf16.Decode(chunks[1])); got != family {
		t.Fatalf("second chunk = %q", got)
	}

	accented := "e\u0301"
	chunks = SplitText("ab"+accented, 3)
	if len(chunks) != 2 {
		t.Fatalf("accented chunks = %d, want 2", len(chunks))
	}
	if got := string(utf16.Decode(chunks[1])); got != accented {
		t.Fatalf("accented tail = %q", got)
	}
}

func TestSplitTextIsolatesNewlines(t *testing.T) {
	for _, input := range []string{"a\nb", "a\r\nb"} {
		chunks := SplitText(input, 16)
		if len(chunks) != 3 {
			t.Fatalf("SplitText(%q) chunks = %d, want 3", input, len(chunks))
		}
		if got := string(utf16.Decode(chunks[0])); got != "a" {
			t.Fatalf("first chunk = %q", got)
		}
		if got := string(utf16.Decode(chunks[1])); got != "\n" && got != "\r\n" {
			t.Fatalf("newline chunk = %q", got)
		}
		if got := string(utf16.Decode(chunks[2])); got != "b" {
			t.Fatalf("last chunk = %q", got)
		}
	}
}

func TestSplitTextSplitsOversizedClusterWithoutBreakingSurrogates(t *testing.T) {
	family := "👨‍👩‍👧‍👦"
	chunks := SplitText(family, 4)
	var rebuilt strings.Builder
	for _, chunk := range chunks {
		if len(chunk) > 4 {
			t.Fatalf("chunk is %d units, want at most 4", len(chunk))
		}
		for i := 0; i < len(chunk); i++ {
			unit := chunk[i]
			if unit >= 0xD800 && unit <= 0xDBFF {
				if i+1 >= len(chunk) || chunk[i+1] < 0xDC00 || chunk[i+1] > 0xDFFF {
					t.Fatalf("chunk %v splits a surrogate pair", chunk)
				}
			}
		}
		rebuilt.WriteString(string(utf16.Decode(chunk)))
	}
	if rebuilt.String() != family {
		t.Fatalf("rebuilt = %q, want %q", rebuilt.String(), family)
	}
}

func TestSplitTextEmptyInput(t *testing.T) {
	if got := SplitText("", 16); got != nil {
		t.Fatalf("SplitText empty = %v, want nil", got)
	}
	if got := SplitText("a", 0); got != nil {
		t.Fatalf("SplitText with zero max = %v, want nil", got)
	}
}
