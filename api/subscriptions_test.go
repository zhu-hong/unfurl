package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/domain/bfzy"
	"local/unfurl/internal/repo/remotehttp"
	"local/unfurl/internal/usecase/subscription"
)

type saveBody struct {
	Path string `json:"path"`
}

type subscriptionBody struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	URL          string    `json:"url"`
	EpisodeCount int       `json:"episodeCount"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

type memoryStore struct {
	subs map[string]subscription.Subscription
	err  error
}

func newMemoryStore(subs ...subscription.Subscription) *memoryStore {
	store := &memoryStore{subs: map[string]subscription.Subscription{}}
	for _, sub := range subs {
		store.subs[sub.ID] = sub
	}
	return store
}

func (m *memoryStore) List() ([]subscription.Subscription, error) {
	if m.err != nil {
		return nil, m.err
	}
	out := make([]subscription.Subscription, 0, len(m.subs))
	for _, sub := range m.subs {
		out = append(out, sub)
	}
	return out, nil
}

func (m *memoryStore) Get(id string) (subscription.Subscription, bool, error) {
	sub, ok := m.subs[id]
	return sub, ok, nil
}

func (m *memoryStore) Put(sub subscription.Subscription) error {
	m.subs[sub.ID] = sub
	return nil
}

func (m *memoryStore) Delete(id string) (bool, error) {
	if _, ok := m.subs[id]; !ok {
		return false, nil
	}
	delete(m.subs, id)
	return true, nil
}

type fakeSaver struct {
	path      string
	cancelled bool
	err       error
}

func (f *fakeSaver) Save(string, []byte) (string, bool, error) {
	return f.path, f.cancelled, f.err
}

type fakePageSource struct {
	body  []byte
	final *url.URL
	err   error
}

func (f *fakePageSource) Fetch(context.Context, string) ([]byte, *url.URL, error) {
	return f.body, f.final, f.err
}

func subscriptionPageHTML(title string, episodes ...string) []byte {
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

func probePageURL(t *testing.T) *url.URL {
	t.Helper()
	parsed, err := url.Parse("https://example.com/detail")
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	return parsed
}

func seedSubscription() subscription.Subscription {
	now := time.Now().Add(-time.Hour)
	return subscription.Subscription{
		ID:   "probe",
		Name: "某剧",
		URL:  "https://example.com/detail",
		Episodes: []bfzy.Episode{
			{Name: "第1集", URL: "https://cdn.example.com/1.m3u8"},
			{Name: "第2集", URL: "https://cdn.example.com/2.m3u8"},
		},
		CreatedAt: now,
		UpdatedAt: now,
	}
}

func newTestSubscriptionService() *subscription.Service {
	return subscription.New(
		&fakePageSource{
			body:  subscriptionPageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8", "第2集$https://cdn.example.com/2.m3u8"),
			final: mustParseURL(),
		},
		newMemoryStore(seedSubscription()),
		&fakeSaver{path: "/tmp/某剧.m3u"},
		"http://127.0.0.1:12138",
	)
}

func mustParseURL() *url.URL {
	parsed, _ := url.Parse("https://example.com/detail")
	return parsed
}

func newSubscriptionEngine(svc *subscription.Service) *gin.Engine {
	return NewRouter(http.NotFoundHandler(), Deps{Subscriptions: svc})
}

func doJSON(t *testing.T, engine *gin.Engine, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	return rec
}

func decodeSubscription(t *testing.T, rec *httptest.ResponseRecorder) subscriptionBody {
	t.Helper()
	var body subscriptionBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode subscription: %v (%s)", err, rec.Body.String())
	}
	return body
}

func TestListSubscriptions(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodGet, "/api/bf/subscriptions", "")

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var list []subscriptionBody
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(list) != 1 || list[0].ID != "probe" || list[0].EpisodeCount != 2 {
		t.Fatalf("list = %+v", list)
	}
	if strings.Contains(rec.Body.String(), "episodes") {
		t.Fatalf("list leaked episodes: %s", rec.Body.String())
	}
}

func TestCreateSubscription(t *testing.T) {
	svc := newTestSubscriptionService()
	engine := newSubscriptionEngine(svc)
	rec := doJSON(t, engine, http.MethodPost, "/api/bf/subscriptions", `{"url":"https://example.com/new"}`)

	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	got := decodeSubscription(t, rec)
	if got.Name != "某剧" || got.EpisodeCount != 2 || got.URL != "https://example.com/new" {
		t.Fatalf("body = %+v", got)
	}
	subs, err := svc.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(subs) != 2 {
		t.Fatalf("subscriptions = %d, want 2", len(subs))
	}
}

func TestCreateRejectsBadURL(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPost, "/api/bf/subscriptions", `{"url":"ftp://x"}`)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionBadURL {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionBadURL)
	}
}

func TestCreateRejectsDuplicate(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPost, "/api/bf/subscriptions", `{"url":"https://example.com/detail"}`)

	if rec.Code != http.StatusConflict {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionDuplicate {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionDuplicate)
	}
}

func TestCreateInvalidPage(t *testing.T) {
	svc := subscription.New(
		&fakePageSource{body: []byte(`<html><body>no playlist</body></html>`), final: mustParseURL()},
		newMemoryStore(),
		&fakeSaver{},
		"http://127.0.0.1:12138",
	)
	rec := doJSON(t, newSubscriptionEngine(svc), http.MethodPost, "/api/bf/subscriptions", `{"url":"https://example.com/new"}`)

	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionInvalidPage {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionInvalidPage)
	}
}

func TestCreateUpstreamError(t *testing.T) {
	svc := subscription.New(
		&fakePageSource{err: errors.New("boom")},
		newMemoryStore(),
		&fakeSaver{},
		"http://127.0.0.1:12138",
	)
	rec := doJSON(t, newSubscriptionEngine(svc), http.MethodPost, "/api/bf/subscriptions", `{"url":"https://example.com/new"}`)

	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionUpstream {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionUpstream)
	}
}

func TestCreateRejectsNonJSONBody(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPost, "/api/bf/subscriptions", "nope")

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := decodeError(t, rec).Code; got != CodeBadRequest {
		t.Fatalf("code = %q, want %q", got, CodeBadRequest)
	}
}

func TestUpdateSubscription(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPatch, "/api/bf/subscriptions/probe", `{"name":"新名"}`)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	got := decodeSubscription(t, rec)
	if got.Name != "新名" || got.EpisodeCount != 2 {
		t.Fatalf("body = %+v", got)
	}
}

func TestUpdateMissing(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPatch, "/api/bf/subscriptions/missing", `{"name":"新名"}`)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionNotFound {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionNotFound)
	}
}

func TestDeleteSubscription(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodDelete, "/api/bf/subscriptions/probe", "")

	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if rec.Body.Len() != 0 {
		t.Fatalf("body = %q, want empty", rec.Body.String())
	}

	second := doJSON(t, engine, http.MethodDelete, "/api/bf/subscriptions/probe", "")
	if second.Code != http.StatusNotFound {
		t.Fatalf("second status = %d", second.Code)
	}
}

func TestRefreshSubscription(t *testing.T) {
	svc := subscription.New(
		&fakePageSource{
			body:  subscriptionPageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8", "第2集$https://cdn.example.com/2.m3u8", "第3集$https://cdn.example.com/3.m3u8"),
			final: mustParseURL(),
		},
		newMemoryStore(seedSubscription()),
		&fakeSaver{},
		"http://127.0.0.1:12138",
	)
	rec := doJSON(t, newSubscriptionEngine(svc), http.MethodPost, "/api/bf/subscriptions/probe/refresh", "")

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := decodeSubscription(t, rec); got.EpisodeCount != 3 {
		t.Fatalf("episodeCount = %d, want 3", got.EpisodeCount)
	}
}

func TestPlaylistFile(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodGet, "/api/bf/subscriptions/probe/playlist.m3u", "")

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "audio/x-mpegurl" {
		t.Fatalf("content-type = %q, want audio/x-mpegurl", got)
	}
	disposition := rec.Header().Get("Content-Disposition")
	if !strings.Contains(disposition, "attachment") || !strings.Contains(disposition, "filename*=UTF-8''") {
		t.Fatalf("content-disposition = %q", disposition)
	}
	want := "#EXTM3U\n" +
		"#EXTINF:-1,第1集\n" +
		"http://127.0.0.1:12138/api/bf/adblock/playlist?url=https%3A%2F%2Fcdn.example.com%2F1.m3u8\n" +
		"#EXTINF:-1,第2集\n" +
		"http://127.0.0.1:12138/api/bf/adblock/playlist?url=https%3A%2F%2Fcdn.example.com%2F2.m3u8\n"
	if rec.Body.String() != want {
		t.Fatalf("body = %q, want %q", rec.Body.String(), want)
	}
}

func TestPlaylistMissing(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodGet, "/api/bf/subscriptions/missing/playlist.m3u", "")

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionNotFound {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionNotFound)
	}
}

func TestListStorageError(t *testing.T) {
	svc := subscription.New(
		&fakePageSource{body: subscriptionPageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8"), final: mustParseURL()},
		&memoryStore{err: errors.New("boom")},
		&fakeSaver{},
		"http://127.0.0.1:12138",
	)
	rec := doJSON(t, newSubscriptionEngine(svc), http.MethodGet, "/api/bf/subscriptions", "")

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d", rec.Code)
	}
	body := decodeError(t, rec)
	if body.Code != CodeInternal {
		t.Fatalf("code = %q, want %q", body.Code, CodeInternal)
	}
	if !strings.Contains(body.Message, "订阅") {
		t.Fatalf("message = %q, want a subscription storage hint", body.Message)
	}
}

// 真正的 HTTP 403 是上游抓取失败，按设计走 502；页面内容里的拦截页才是 422。
func TestCreateUpstream403(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	}))
	defer upstream.Close()

	svc := subscription.New(
		remotehttp.New(upstream.Client()),
		newMemoryStore(),
		&fakeSaver{},
		"http://127.0.0.1:12138",
	)
	rec := doJSON(t, newSubscriptionEngine(svc), http.MethodPost, "/api/bf/subscriptions", `{"url":"`+upstream.URL+`"}`)

	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionUpstream {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionUpstream)
	}
}

func TestSaveSubscription(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPost, "/api/bf/subscriptions/probe/save", "")

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var body saveBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode save: %v", err)
	}
	if body.Path != "/tmp/某剧.m3u" {
		t.Fatalf("path = %q", body.Path)
	}
}

func TestSaveCancel(t *testing.T) {
	svc := subscription.New(
		&fakePageSource{body: subscriptionPageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8"), final: mustParseURL()},
		newMemoryStore(seedSubscription()),
		&fakeSaver{cancelled: true},
		"http://127.0.0.1:12138",
	)
	rec := doJSON(t, newSubscriptionEngine(svc), http.MethodPost, "/api/bf/subscriptions/probe/save", "")

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var body saveBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode save: %v", err)
	}
	if body.Path != "" {
		t.Fatalf("path = %q, want empty", body.Path)
	}
}

func TestSaveFailed(t *testing.T) {
	svc := subscription.New(
		&fakePageSource{body: subscriptionPageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8"), final: mustParseURL()},
		newMemoryStore(seedSubscription()),
		&fakeSaver{err: errors.New("disk full")},
		"http://127.0.0.1:12138",
	)
	rec := doJSON(t, newSubscriptionEngine(svc), http.MethodPost, "/api/bf/subscriptions/probe/save", "")

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionSaveFailed {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionSaveFailed)
	}
}

func TestSaveMissing(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPost, "/api/bf/subscriptions/missing/save", "")

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := decodeError(t, rec).Code; got != CodeSubscriptionNotFound {
		t.Fatalf("code = %q, want %q", got, CodeSubscriptionNotFound)
	}
}

// 播放器拿到的地址不能带 attachment，否则可能被当成下载文件。
func TestPlaylistInline(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodGet, "/api/bf/subscriptions/probe/playlist.m3u?inline=1", "")

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Disposition"); got != "" {
		t.Fatalf("content-disposition = %q, want empty", got)
	}
	if got := rec.Header().Get("Content-Type"); got != "audio/x-mpegurl" {
		t.Fatalf("content-type = %q", got)
	}
}
