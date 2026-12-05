package bfzy_test

import (
	"errors"
	"net/url"
	"os"
	"testing"

	"local/unfurl/internal/domain/bfzy"
)

func mustURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	parsed, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("parse url %q: %v", raw, err)
	}
	return parsed
}

// pageWithTitle builds the smallest page the parser accepts, so title cases
// only exercise the title rules.
func pageWithTitle(title string) []byte {
	return []byte(`<html><head><title>` + title + `</title></head><body>
<div class="playlist wbox bfzym3u8">
<input name="copy_bfzym3u8[]" value="第一集$https://example.com/1.m3u8">
</div></body></html>`)
}

func TestParseRealPage(t *testing.T) {
	raw, err := os.ReadFile("testdata/detail_161114.html")
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}

	page, err := bfzy.Parse(raw, mustURL(t, "https://bfzy5.tv/index.php/vod/detail/id/161114.html"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if page.Title != "背后 第二季" {
		t.Fatalf("title = %q, want %q", page.Title, "背后 第二季")
	}
	if len(page.Episodes) != 27 {
		t.Fatalf("episodes = %d, want 27", len(page.Episodes))
	}

	wantFirst := bfzy.Episode{
		Name: "20260905长播客",
		URL:  "https://v.fengbao14.com/video/beihoudierji/6f587f31d5be/index.m3u8",
	}
	if page.Episodes[0] != wantFirst {
		t.Fatalf("first episode = %+v, want %+v", page.Episodes[0], wantFirst)
	}
	wantLast := bfzy.Episode{
		Name: "20261205第14期",
		URL:  "https://v.fengbao14.com/video/beihoudierji/18829d1a913f/index.m3u8",
	}
	if page.Episodes[len(page.Episodes)-1] != wantLast {
		t.Fatalf("last episode = %+v, want %+v", page.Episodes[len(page.Episodes)-1], wantLast)
	}
}

func TestParseTitleFallbacks(t *testing.T) {
	cases := []struct {
		name  string
		title string
		want  string
	}{
		{"detail intro suffix", "某剧详情介绍-某剧在线观看-某剧高清资源 - 暴风资源", "某剧"},
		{"online suffix", "某剧在线观看-某剧高清资源 - 暴风资源", "某剧"},
		{"site suffix", "某剧 - 暴风资源", "某剧"},
		{"empty", "", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			page, err := bfzy.Parse(pageWithTitle(tc.title), mustURL(t, "https://example.com/vod/detail/1.html"))
			if err != nil {
				t.Fatalf("Parse: %v", err)
			}
			if page.Title != tc.want {
				t.Fatalf("title = %q, want %q", page.Title, tc.want)
			}
		})
	}
}

func TestParseResolvesRelativeURLsAndEntities(t *testing.T) {
	html := []byte(`<html><head><title>某剧</title></head><body>
<div class="playlist wbox bfzym3u8">
<input name="copy_bfzym3u8[]" value="第1集$../v/1/index.m3u8?a=1&amp;b=2">
<input name="copy_bfzym3u8[]" value="$https://cdn.example.com/2.m3u8">
<input name="copy_bfzym3u8[]" value="坏条目">
<input name="copy_bfzym3u8[]" value="第4集$ftp://example.com/4.m3u8">
<input name="copy_bfzym3u8[]" value="第5集$">
</div></body></html>`)

	page, err := bfzy.Parse(html, mustURL(t, "https://example.com/vod/detail/1.html"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	want := []bfzy.Episode{
		{Name: "第1集", URL: "https://example.com/vod/v/1/index.m3u8?a=1&b=2"},
		{Name: "第2集", URL: "https://cdn.example.com/2.m3u8"},
	}
	if len(page.Episodes) != len(want) {
		t.Fatalf("episodes = %+v, want %+v", page.Episodes, want)
	}
	for i := range want {
		if page.Episodes[i] != want[i] {
			t.Fatalf("episode %d = %+v, want %+v", i, page.Episodes[i], want[i])
		}
	}
}

func TestParseRejectsPageWithoutPlaylist(t *testing.T) {
	cases := []struct {
		name string
		html string
	}{
		{"no section", `<html><body>no playlist</body></html>`},
		{"empty section", `<div class="playlist wbox bfzym3u8"></div>`},
		{"no dollar", `<div class="playlist wbox bfzym3u8"><input name="copy_bfzym3u8[]" value="no-dollar"></div>`},
		{"only unsupported urls", `<div class="playlist wbox bfzym3u8"><input name="copy_bfzym3u8[]" value="第1集$ftp://example.com/1.m3u8"></div>`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := bfzy.Parse([]byte(tc.html), mustURL(t, "https://example.com/vod/detail/1.html"))
			if !errors.Is(err, bfzy.ErrNoPlaylist) {
				t.Fatalf("err = %v, want ErrNoPlaylist", err)
			}
		})
	}
}

func TestParseIgnoresOtherSources(t *testing.T) {
	html := []byte(`<div class="playlist wbox other">
<input name="copy_other[]" value="第1集$https://example.com/1.m3u8">
</div>`)

	_, err := bfzy.Parse(html, mustURL(t, "https://example.com/vod/detail/1.html"))
	if !errors.Is(err, bfzy.ErrNoPlaylist) {
		t.Fatalf("err = %v, want ErrNoPlaylist", err)
	}
}

func TestParseUsesFirstPlaylistSection(t *testing.T) {
	html := []byte(`<div class="playlist wbox bfzym3u8">
<input name="copy_bfzym3u8[]" value="第一集$https://example.com/1.m3u8">
</div>
<div class="playlist wbox bfzym3u8">
<input name="copy_bfzym3u8[]" value="第二集$https://example.com/2.m3u8">
</div>`)

	page, err := bfzy.Parse(html, mustURL(t, "https://example.com/vod/detail/1.html"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if len(page.Episodes) != 1 || page.Episodes[0].Name != "第一集" {
		t.Fatalf("episodes = %+v, want only the first section", page.Episodes)
	}
}
