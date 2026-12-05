package api

import (
	"bytes"
	"encoding/binary"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRouterFavicon(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/favicon.ico", nil)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
	}
	if got := rec.Header().Get("Content-Type"); got != "image/x-icon" {
		t.Fatalf("Content-Type = %q, want image/x-icon", got)
	}

	body := rec.Body.Bytes()
	if !bytes.HasPrefix(body, []byte{0x00, 0x00, 0x01, 0x00}) {
		t.Fatalf("body does not start with the ICO magic number: % x", body[:min(len(body), 8)])
	}
	if len(body) < 1024 {
		t.Fatalf("favicon is only %d bytes, expected a multi-size icon", len(body))
	}
}

// TestFaviconHasTransparentCorners keeps the icon from regressing to a white
// square: encoding tools that composite the SVG onto white produce opaque
// corners, which stand out on every browser tab.
func TestFaviconHasTransparentCorners(t *testing.T) {
	const headerSize = 6
	if len(faviconICO) < headerSize {
		t.Fatalf("favicon is only %d bytes", len(faviconICO))
	}

	count := int(binary.LittleEndian.Uint16(faviconICO[4:6]))
	if count == 0 {
		t.Fatal("favicon contains no images")
	}

	// Decode the largest frame; small frames antialias the rounded corner.
	largestArea, largestOffset := 0, -1
	for i := 0; i < count; i++ {
		entry := headerSize + i*16
		if entry+16 > len(faviconICO) {
			t.Fatalf("favicon directory entry %d is truncated", i)
		}
		width := int(faviconICO[entry])
		if width == 0 {
			width = 256
		}
		height := int(faviconICO[entry+1])
		if height == 0 {
			height = 256
		}
		offset := int(binary.LittleEndian.Uint32(faviconICO[entry+12:]))
		if width*height > largestArea {
			largestArea = width * height
			largestOffset = offset
		}
	}

	if largestOffset < 0 || largestOffset >= len(faviconICO) {
		t.Fatalf("favicon frame offset %d is out of range", largestOffset)
	}
	frame, err := png.Decode(bytes.NewReader(faviconICO[largestOffset:]))
	if err != nil {
		t.Fatalf("decode favicon frame: %v", err)
	}

	if _, _, _, alpha := frame.At(0, 0).RGBA(); alpha != 0 {
		t.Fatalf("corner alpha = %d, want 0 (transparent)", alpha)
	}
}
