package subscription_test

import (
	"context"
	"errors"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"local/unfurl/internal/domain/bfzy"
	"local/unfurl/internal/usecase/subscription"
)

const testBaseURL = "http://127.0.0.1:12138"

type fakeSource struct {
	body  []byte
	final *url.URL
	err   error
	calls int
}

func (f *fakeSource) Fetch(context.Context, string) ([]byte, *url.URL, error) {
	f.calls++
	return f.body, f.final, f.err
}

type fakeSaver struct {
	path      string
	cancelled bool
	err       error
	name      string
	content   []byte
	calls     int
}

func (f *fakeSaver) Save(name string, content []byte) (string, bool, error) {
	f.calls++
	f.name = name
	f.content = append([]byte(nil), content...)
	return f.path, f.cancelled, f.err
}

type fakeStore struct {
	subs map[string]subscription.Subscription
	err  error
}

func newFakeStore(subs ...subscription.Subscription) *fakeStore {
	store := &fakeStore{subs: map[string]subscription.Subscription{}}
	for _, sub := range subs {
		store.subs[sub.ID] = sub
	}
	return store
}

func (f *fakeStore) List() ([]subscription.Subscription, error) {
	if f.err != nil {
		return nil, f.err
	}
	out := make([]subscription.Subscription, 0, len(f.subs))
	for _, sub := range f.subs {
		out = append(out, sub)
	}
	return out, nil
}

func (f *fakeStore) Get(id string) (subscription.Subscription, bool, error) {
	sub, ok := f.subs[id]
	return sub, ok, nil
}

func (f *fakeStore) Put(sub subscription.Subscription) error {
	f.subs[sub.ID] = sub
	return nil
}

func (f *fakeStore) Delete(id string) (bool, error) {
	if _, ok := f.subs[id]; !ok {
		return false, nil
	}
	delete(f.subs, id)
	return true, nil
}

func mustURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	parsed, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("parse url %q: %v", raw, err)
	}
	return parsed
}

// pageHTML builds a page the parser accepts. Each episode is "name$url".
func pageHTML(title string, episodes ...string) []byte {
	var builder strings.Builder
	builder.WriteString(`<html><head><title>` + title + `</title></head><body>`)
	builder.WriteString(`<div class="playlist wbox bfzym3u8">`)
	for _, episode := range episodes {
		name, rawURL, _ := strings.Cut(episode, "$")
		builder.WriteString(`<input name="copy_bfzym3u8[]" value="` + name + `$` + rawURL + `">`)
	}
	builder.WriteString(`</div></body></html>`)
	return []byte(builder.String())
}

func newService(src subscription.PageSource, store subscription.Store, savers ...subscription.FileSaver) *subscription.Service {
	saver := subscription.FileSaver(&fakeSaver{})
	if len(savers) > 0 {
		saver = savers[0]
	}
	return subscription.New(src, store, saver, testBaseURL+"/")
}

func oldSubscription(id, name, pageURL string, episodes ...bfzy.Episode) subscription.Subscription {
	created := time.Now().Add(-time.Hour)
	return subscription.Subscription{
		ID:        id,
		Name:      name,
		URL:       pageURL,
		Episodes:  episodes,
		CreatedAt: created,
		UpdatedAt: created,
	}
}

func TestAddParsesPageAndStores(t *testing.T) {
	src := &fakeSource{
		body:  pageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8"),
		final: mustURL(t, "https://example.com/detail/1.html"),
	}
	store := newFakeStore()

	got, err := newService(src, store).Add(context.Background(), "https://example.com/detail/1.html")
	if err != nil {
		t.Fatalf("Add: %v", err)
	}
	if got.Name != "某剧" {
		t.Fatalf("name = %q, want %q", got.Name, "某剧")
	}
	if !strings.HasPrefix(got.ID, "sub_") {
		t.Fatalf("id = %q, want sub_ prefix", got.ID)
	}
	if len(got.Episodes) != 1 || got.Episodes[0].URL != "https://cdn.example.com/1.m3u8" {
		t.Fatalf("episodes = %+v", got.Episodes)
	}
	if got.CreatedAt.IsZero() || got.UpdatedAt.IsZero() {
		t.Fatal("timestamps are zero")
	}
	if _, ok := store.subs[got.ID]; !ok {
		t.Fatal("subscription was not stored")
	}
}

func TestAddDefaultsNameWhenPageTitleEmpty(t *testing.T) {
	src := &fakeSource{
		body:  pageHTML("", "第1集$https://cdn.example.com/1.m3u8"),
		final: mustURL(t, "https://example.com/detail/1.html"),
	}
	got, err := newService(src, newFakeStore()).Add(context.Background(), "https://example.com/detail/1.html")
	if err != nil {
		t.Fatalf("Add: %v", err)
	}
	if got.Name != "暴风资源订阅" {
		t.Fatalf("name = %q, want 暴风资源订阅", got.Name)
	}
}

func TestAddRejectsBadURL(t *testing.T) {
	for _, raw := range []string{"", "ftp://example.com/x", "example.com/x"} {
		t.Run(raw, func(t *testing.T) {
			src := &fakeSource{}
			_, err := newService(src, newFakeStore()).Add(context.Background(), raw)
			if !errors.Is(err, subscription.ErrBadURL) {
				t.Fatalf("err = %v, want ErrBadURL", err)
			}
			if src.calls != 0 {
				t.Fatalf("source fetched %d times, want 0", src.calls)
			}
		})
	}
}

func TestAddMapsUpstreamError(t *testing.T) {
	src := &fakeSource{err: errors.New("boom")}
	_, err := newService(src, newFakeStore()).Add(context.Background(), "https://example.com/detail/1.html")
	if !errors.Is(err, subscription.ErrUpstream) {
		t.Fatalf("err = %v, want ErrUpstream", err)
	}
}

func TestAddMapsInvalidPage(t *testing.T) {
	src := &fakeSource{
		body:  []byte(`<html><body>no playlist</body></html>`),
		final: mustURL(t, "https://example.com/detail/1.html"),
	}
	_, err := newService(src, newFakeStore()).Add(context.Background(), "https://example.com/detail/1.html")
	if !errors.Is(err, subscription.ErrInvalidPage) {
		t.Fatalf("err = %v, want ErrInvalidPage", err)
	}
}

func TestAddRejectsDuplicateURL(t *testing.T) {
	store := newFakeStore(oldSubscription("sub_old", "旧", "https://example.com/detail/1.html"))
	src := &fakeSource{
		body:  pageHTML("新", "第1集$https://cdn.example.com/1.m3u8"),
		final: mustURL(t, "https://example.com/detail/1.html"),
	}

	_, err := newService(src, store).Add(context.Background(), "https://example.com/detail/1.html")
	if !errors.Is(err, subscription.ErrDuplicate) {
		t.Fatalf("err = %v, want ErrDuplicate", err)
	}
}

func TestUpdateOnlyNameDoesNotFetch(t *testing.T) {
	episodes := []bfzy.Episode{{Name: "第一集", URL: "https://cdn.example.com/1.m3u8"}}
	existing := oldSubscription("sub_1", "旧名", "https://example.com/detail/1.html", episodes...)
	store := newFakeStore(existing)
	src := &fakeSource{}

	got, err := newService(src, store).Update(context.Background(), "sub_1", "新名", "")
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if got.Name != "新名" {
		t.Fatalf("name = %q, want 新名", got.Name)
	}
	if src.calls != 0 {
		t.Fatalf("source fetched %d times, want 0", src.calls)
	}
	if !got.UpdatedAt.Equal(existing.UpdatedAt) {
		t.Fatalf("updatedAt changed from %v to %v", existing.UpdatedAt, got.UpdatedAt)
	}
	if !slices.Equal(got.Episodes, episodes) {
		t.Fatalf("episodes = %+v", got.Episodes)
	}
}

func TestUpdateURLReparsesAndUpdatesTimestamp(t *testing.T) {
	existing := oldSubscription("sub_1", "旧名", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一集", URL: "https://cdn.example.com/1.m3u8"})
	store := newFakeStore(existing)
	src := &fakeSource{
		body:  pageHTML("新剧", "第1集$https://cdn.example.com/new.m3u8"),
		final: mustURL(t, "https://example.com/detail/2.html"),
	}

	got, err := newService(src, store).Update(context.Background(), "sub_1", "", "https://example.com/detail/2.html")
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if src.calls != 1 {
		t.Fatalf("source fetched %d times, want 1", src.calls)
	}
	if got.URL != "https://example.com/detail/2.html" {
		t.Fatalf("url = %q", got.URL)
	}
	if got.Name != "旧名" {
		t.Fatalf("name = %q, want 旧名", got.Name)
	}
	if len(got.Episodes) != 1 || got.Episodes[0].URL != "https://cdn.example.com/new.m3u8" {
		t.Fatalf("episodes = %+v", got.Episodes)
	}
	if !got.UpdatedAt.After(existing.UpdatedAt) {
		t.Fatalf("updatedAt = %v, want after %v", got.UpdatedAt, existing.UpdatedAt)
	}
}

func TestUpdateFailureKeepsOldRecord(t *testing.T) {
	existing := oldSubscription("sub_1", "旧名", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一集", URL: "https://cdn.example.com/1.m3u8"})
	store := newFakeStore(existing)
	src := &fakeSource{err: errors.New("boom")}

	_, err := newService(src, store).Update(context.Background(), "sub_1", "新名", "https://example.com/detail/2.html")
	if !errors.Is(err, subscription.ErrUpstream) {
		t.Fatalf("err = %v, want ErrUpstream", err)
	}
	if got := store.subs["sub_1"]; got.Name != existing.Name || got.URL != existing.URL ||
		!slices.Equal(got.Episodes, existing.Episodes) || !got.UpdatedAt.Equal(existing.UpdatedAt) {
		t.Fatalf("record changed on failure: %+v", got)
	}
}

func TestRefreshReplacesEpisodesAndName(t *testing.T) {
	existing := oldSubscription("sub_1", "旧标题", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "旧集", URL: "https://cdn.example.com/old.m3u8"})
	store := newFakeStore(existing)
	src := &fakeSource{
		body:  pageHTML("页面标题", "第1集$https://cdn.example.com/new.m3u8", "第2集$https://cdn.example.com/2.m3u8"),
		final: mustURL(t, "https://example.com/detail/1.html"),
	}

	got, err := newService(src, store).Refresh(context.Background(), "sub_1")
	if err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	if got.Name != "页面标题" {
		t.Fatalf("name = %q, want 页面标题", got.Name)
	}
	if len(got.Episodes) != 2 || got.Episodes[0].URL != "https://cdn.example.com/new.m3u8" {
		t.Fatalf("episodes = %+v", got.Episodes)
	}
	if !got.UpdatedAt.After(existing.UpdatedAt) {
		t.Fatalf("updatedAt did not advance")
	}
}

func TestRefreshKeepsNameWhenPageTitleEmpty(t *testing.T) {
	existing := oldSubscription("sub_1", "旧标题", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "旧集", URL: "https://cdn.example.com/old.m3u8"})
	store := newFakeStore(existing)
	src := &fakeSource{
		body:  pageHTML("", "第1集$https://cdn.example.com/new.m3u8"),
		final: mustURL(t, "https://example.com/detail/1.html"),
	}

	got, err := newService(src, store).Refresh(context.Background(), "sub_1")
	if err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	if got.Name != "旧标题" {
		t.Fatalf("name = %q, want 旧标题", got.Name)
	}
}

func TestRefreshFailureKeepsEpisodes(t *testing.T) {
	existing := oldSubscription("sub_1", "某剧", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一集", URL: "https://cdn.example.com/1.m3u8"})
	store := newFakeStore(existing)
	src := &fakeSource{err: errors.New("boom")}

	_, err := newService(src, store).Refresh(context.Background(), "sub_1")
	if !errors.Is(err, subscription.ErrUpstream) {
		t.Fatalf("err = %v, want ErrUpstream", err)
	}
	if got := store.subs["sub_1"]; got.Name != existing.Name || !slices.Equal(got.Episodes, existing.Episodes) {
		t.Fatalf("record changed on failure: %+v", got)
	}
}

func TestDeleteMissing(t *testing.T) {
	err := newService(&fakeSource{}, newFakeStore()).Delete("nope")
	if !errors.Is(err, subscription.ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
}

func TestExportPlainList(t *testing.T) {
	sub := oldSubscription("sub_1", "剧名", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一集", URL: "https://example.com/1.m3u8"},
		bfzy.Episode{Name: "第二集", URL: "https://example.com/2.m3u8"})
	store := newFakeStore(sub)

	content, filename, err := newService(&fakeSource{}, store).Export("sub_1")
	if err != nil {
		t.Fatalf("Export: %v", err)
	}
	if filename != "剧名.m3u" {
		t.Fatalf("filename = %q", filename)
	}
	want := "#EXTM3U\n" +
		"#EXTINF:-1,第一集\n" +
		"http://127.0.0.1:12138/api/bf/adblock/playlist?url=https%3A%2F%2Fexample.com%2F1.m3u8\n" +
		"#EXTINF:-1,第二集\n" +
		"http://127.0.0.1:12138/api/bf/adblock/playlist?url=https%3A%2F%2Fexample.com%2F2.m3u8\n"
	if string(content) != want {
		t.Fatalf("content = %q, want %q", content, want)
	}
	if strings.Contains(string(content), "tvg-logo") || strings.Contains(string(content), "group-title") {
		t.Fatalf("content carries metadata: %s", content)
	}
}

func TestExportSanitizesFilename(t *testing.T) {
	sub := oldSubscription("sub_1", `a/b:c*d?e`, "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一集", URL: "https://example.com/1.m3u8"})
	_, filename, err := newService(&fakeSource{}, newFakeStore(sub)).Export("sub_1")
	if err != nil {
		t.Fatalf("Export: %v", err)
	}
	if filename != "a_b_c_d_e.m3u" {
		t.Fatalf("filename = %q, want a_b_c_d_e.m3u", filename)
	}
}

func TestExportReplacesNewlinesInNames(t *testing.T) {
	sub := oldSubscription("sub_1", "剧名", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一\n集", URL: "https://example.com/1.m3u8"})
	content, _, err := newService(&fakeSource{}, newFakeStore(sub)).Export("sub_1")
	if err != nil {
		t.Fatalf("Export: %v", err)
	}
	if !strings.Contains(string(content), "#EXTINF:-1,第一 集\n") {
		t.Fatalf("content = %q", content)
	}
}

func TestExportMissing(t *testing.T) {
	_, _, err := newService(&fakeSource{}, newFakeStore()).Export("nope")
	if !errors.Is(err, subscription.ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
}

func TestDownloadSavesContent(t *testing.T) {
	sub := oldSubscription("sub_1", "剧名", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一集", URL: "https://example.com/1.m3u8"})
	saver := &fakeSaver{path: "/tmp/剧名.m3u"}

	path, cancelled, err := newService(&fakeSource{}, newFakeStore(sub), saver).Download("sub_1")
	if err != nil {
		t.Fatalf("Download: %v", err)
	}
	if cancelled || path != "/tmp/剧名.m3u" {
		t.Fatalf("path = %q, cancelled = %v", path, cancelled)
	}
	if saver.name != "剧名.m3u" {
		t.Fatalf("suggested name = %q", saver.name)
	}
	if !strings.HasPrefix(string(saver.content), "#EXTM3U\n") {
		t.Fatalf("content = %q", saver.content)
	}
}

func TestDownloadCancel(t *testing.T) {
	sub := oldSubscription("sub_1", "剧名", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一集", URL: "https://example.com/1.m3u8"})
	saver := &fakeSaver{cancelled: true}

	path, cancelled, err := newService(&fakeSource{}, newFakeStore(sub), saver).Download("sub_1")
	if err != nil {
		t.Fatalf("Download: %v", err)
	}
	if !cancelled || path != "" {
		t.Fatalf("path = %q, cancelled = %v", path, cancelled)
	}
}

func TestDownloadSaveFailure(t *testing.T) {
	sub := oldSubscription("sub_1", "剧名", "https://example.com/detail/1.html",
		bfzy.Episode{Name: "第一集", URL: "https://example.com/1.m3u8"})
	saver := &fakeSaver{err: errors.New("disk full")}

	_, _, err := newService(&fakeSource{}, newFakeStore(sub), saver).Download("sub_1")
	if !errors.Is(err, subscription.ErrSaveFailed) {
		t.Fatalf("err = %v, want ErrSaveFailed", err)
	}
}
