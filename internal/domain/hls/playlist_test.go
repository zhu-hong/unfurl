package hls

import (
	"errors"
	"net/url"
	"slices"
	"strings"
	"testing"
)

func TestParseMediaResolvesSegmentsAndKeyURIs(t *testing.T) {
	base, _ := url.Parse("https://example.com/v/a/index.m3u8")
	text := strings.Join([]string{
		"#EXTM3U",
		"#EXT-X-VERSION:3",
		`#EXT-X-KEY:METHOD=AES-128,URI="key.bin"`,
		`#EXT-X-MAP:URI="/maps/init.mp4"`,
		"#EXTINF:4,",
		"0000000.ts?token=abc",
		"#EXTINF:3.5,",
		"/cdn/0000001.ts",
		"#EXT-X-ENDLIST",
	}, "\n")

	m, err := ParseMedia(text, base)
	if err != nil {
		t.Fatalf("ParseMedia: %v", err)
	}
	if !m.EndList {
		t.Fatal("EndList = false, want true")
	}
	got := []string{}
	for _, it := range m.Items {
		if it.Segment != nil {
			got = append(got, it.Segment.URI)
		}
	}
	want := []string{
		"https://example.com/v/a/0000000.ts?token=abc",
		"https://example.com/cdn/0000001.ts",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("segment URIs = %v, want %v", got, want)
	}
	if !strings.Contains(m.String(), `URI="https://example.com/v/a/key.bin"`) {
		t.Fatalf("key URI not absolutized:\n%s", m.String())
	}
	if !strings.Contains(m.String(), `URI="https://example.com/maps/init.mp4"`) {
		t.Fatalf("map URI not absolutized:\n%s", m.String())
	}
}

func TestParseMediaRejectsGarbage(t *testing.T) {
	base, _ := url.Parse("https://example.com/index.m3u8")
	for _, text := range []string{"", "<html>403 Forbidden</html>", "#EXTM3U\n"} {
		if _, err := ParseMedia(text, base); !errors.Is(err, ErrNotPlaylist) {
			t.Fatalf("ParseMedia(%q) err = %v, want ErrNotPlaylist", text, err)
		}
	}
}

func TestParseMasterPicksHighestBandwidth(t *testing.T) {
	base, _ := url.Parse("https://example.com/v/index.m3u8")
	text := "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nhigh/index.m3u8\n"
	vs, err := ParseMaster(text, base)
	if err != nil {
		t.Fatalf("ParseMaster: %v", err)
	}
	if best := BestVariant(vs); best.URI != "https://example.com/v/high/index.m3u8" {
		t.Fatalf("best = %q", best.URI)
	}
}

func TestParseMediaIgnoresUnpairedURIs(t *testing.T) {
	base, _ := url.Parse("https://example.com/index.m3u8")
	m, err := ParseMedia("#EXTM3U\nbare.ts\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n", base)
	if err != nil {
		t.Fatalf("ParseMedia: %v", err)
	}
	var segs []*Segment
	for _, it := range m.Items {
		if it.Segment != nil {
			segs = append(segs, it.Segment)
		}
	}
	if len(segs) != 1 || segs[0].URI != "https://example.com/0000001.ts" {
		t.Fatalf("segments = %+v", segs)
	}
}

func TestParseMasterIgnoresAverageBandwidth(t *testing.T) {
	base, _ := url.Parse("https://example.com/v/index.m3u8")
	text := "#EXTM3U\n#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=100000,BANDWIDTH=5000000\nhigh/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\nmid/index.m3u8\n"
	vs, err := ParseMaster(text, base)
	if err != nil {
		t.Fatalf("ParseMaster: %v", err)
	}
	if best := BestVariant(vs); best.Bandwidth != 5000000 || !strings.HasSuffix(best.URI, "high/index.m3u8") {
		t.Fatalf("best = %+v", best)
	}
}

func TestBestVariantWithoutBandwidthFallsBackToFirst(t *testing.T) {
	base, _ := url.Parse("https://example.com/v/index.m3u8")
	vs, err := ParseMaster("#EXTM3U\n#EXT-X-STREAM-INF:CODECS=\"avc1\"\na/index.m3u8\n#EXT-X-STREAM-INF:CODECS=\"avc1\"\nb/index.m3u8\n", base)
	if err != nil {
		t.Fatalf("ParseMaster: %v", err)
	}
	if best := BestVariant(vs); best.URI != "https://example.com/v/a/index.m3u8" {
		t.Fatalf("best = %+v", best)
	}
}

func TestHasExternalRenditions(t *testing.T) {
	withAudio := "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aac\",NAME=\"zh\",URI=\"audio/zh.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO=\"aac\"\nv/index.m3u8\n"
	if !HasExternalRenditions(withAudio) {
		t.Fatal("audio rendition not detected")
	}
	if HasExternalRenditions("#EXTM3U\n#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID=\"cc\",NAME=\"en\",INSTREAM-ID=\"CC1\"\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nv/index.m3u8\n") {
		t.Fatal("in-band captions reported as external")
	}
}
