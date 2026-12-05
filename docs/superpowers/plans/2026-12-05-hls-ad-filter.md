# HLS 去广告工具实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Unfurl 里加一个「视频去广告」工具：贴入 m3u8 地址，得到本机播放地址，过滤掉插播广告分片，一键交给 IINA 播放。

**Architecture:** 纯函数式的 domain 层负责解析播放列表、判定广告分片、把 URI 绝对化；usecase 串联"拉取 → 过滤 → 存会话"，内存存储按 TTL 保存改写后的列表；api 层用 gin 暴露三个接口并经 `main.go` 组装。分片不做转发，播放器直连源站。

**Tech Stack:** Go 1.26 / gin v1.12.0 / Wails v3.1.0 / React 19 / TanStack Router / shadcn + Base UI / Tailwind v4 / sonner

**Spec:** `docs/superpowers/specs/2026-12-05-hls-ad-filter-design.md`

## Global Constraints

- 分层方向：`domain` 不 import `usecase`/`api`/`repo`；`usecase` 只依赖 `domain` 和它自己声明的接口；HTTP 层只做协议转换和错误映射；组装只在 `main.go`。
- 包注释与导出标识符用英文，遵循仓库现有风格（参考 `api/doc.go`、`internal/server/server.go`）。
- Go 侧不引入新的第三方依赖；m3u8 手写解析，CORS 手写中间件，HTTP 用 `net/http`。前端只允许 shadcn 生成的组件及其 peer 依赖（sonner），不额外装库。
- 监听地址保持 `:12138` 不变。
- 广告关键词默认 `adjump`（大小写不敏感）；判定规则与回退规则必须和 spec §5.3 完全一致。
- 过滤后播放列表里所有分片 URI 必须是源站绝对地址。
- 前端改完必须跑 `cd frontend && pnpm format`（Biome，只格式化）；组件只从 shadcn 加，颜色走 CSS 变量。
- 每个任务结束时 `go test ./...` 必须是绿的。

## Review Focus

1. **分片 URI 带查询串或相对路径**（`0000010.ts?token=abc`）：必须解析成绝对地址且保留 query，否则播放器 404。
2. **`#EXT-X-KEY`/`#EXT-X-MAP` 的相对 URI**：原样保留会指回 `127.0.0.1`，取 key 404 后整条流解不出来。必须和分片一样绝对化。
3. **源站返回 HTML 错误页或空 body**：必须报 `invalid_playlist`（422），不能当成合法列表吐出空文件。
4. **主播放列表输入**（多码率 variant）：必须选最高码率一路继续过滤，而不是报错；媒体列表没有 `#EXT-X-ENDLIST` 时按直播流拒绝（`unsupported`）。
5. **畸形行**：缺少 `#EXTINF` 的裸 URI、超 4 MB 的响应、只有标签没有分片的列表，不能 panic，也不能悄悄吞掉内容。

---

### Task 1: 播放列表解析（domain）

**Files:**
- Create: `internal/domain/hls/playlist.go`
- Create: `internal/domain/hls/playlist_test.go`

**Interfaces:**
- Consumes: 无
- Produces:
  - `type Segment struct { URI string; Duration float64 }`
  - `type Item struct { Tag string; Segment *Segment }`（`Tag` 非空表示标签行，`Segment` 非空表示分片）
  - `type Media struct { Items []Item; EndList bool; Base *url.URL }`
  - `func IsMaster(text string) bool`
  - `type Variant struct { URI string; Bandwidth int }`
  - `func ParseMaster(text string, base *url.URL) ([]Variant, error)`
  - `func BestVariant(vs []Variant) Variant`
  - `func ParseMedia(text string, base *url.URL) (*Media, error)`
  - `func (m *Media) String() string`
  - `var ErrNotPlaylist = errors.New("not an m3u8 playlist")`

- [ ] **Step 1: 写失败测试**

```go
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./internal/domain/hls/ -run TestParse -v`
Expected: FAIL，`undefined: ParseMedia` 等编译错误

- [ ] **Step 3: 实现解析**

要点：逐行扫描；`#EXT-X-STREAM-INF` 的下一行是 variant URI，`BANDWIDTH=<n>` 用正则或字符串切分取；`#EXTINF:<d>,` 与紧随其后的 URI 行组成 `Segment`；`#EXT-X-ENDLIST` 置 `EndList`；`#EXT-X-KEY`/`#EXT-X-MAP`/`#EXT-X-SESSION-KEY` 标签里的 `URI="..."` 按 `base` 解析成绝对地址后回写。`IsMaster` 只看是否出现 `#EXT-X-STREAM-INF`。空文本、不含 `#EXTM3U`、或既无 `#EXTINF` 也无 `#EXT-X-STREAM-INF` 时返回 `ErrNotPlaylist`。`String()` 按 `Items` 顺序拼回，标签行原样输出，段输出 `#EXTINF:<d>,\n<uri>`，`EndList` 时末尾补 `#EXT-X-ENDLIST`。

- [ ] **Step 4: 跑测试确认通过**

Run: `go test ./internal/domain/hls/ -run TestParse -v`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add internal/domain/hls/
git commit -m "添加 HLS 播放列表解析：分片与 key URI 绝对化"
```

---

### Task 2: 广告判定与过滤（domain）

**Files:**
- Create: `internal/domain/hls/filter.go`
- Create: `internal/domain/hls/filter_test.go`
- Create: `internal/domain/hls/testdata/real_playlist.m3u8`（把 `https://v.fengbao14.com/video/JOJOdeqimiaomaoxianbiaomayelang/d097a2328f0a/index.m3u8` 的原始响应原样存下）

**Interfaces:**
- Consumes: Task 1 的 `Media`、`Item`、`Segment`、`ParseMedia`
- Produces:
  - `type FilterOptions struct { Keywords []string }`
  - `type Report struct { Segments int; Kept int; Dropped int; SourceDuration float64; KeptDuration float64; Warnings []string }`
  - `func Filter(m *Media, opts FilterOptions) (*Media, Report)`
  - 常量 `const WarningRuleMismatch = "rule_mismatch"`

- [ ] **Step 1: 写失败测试**

```go
func TestFilterRealPlaylist(t *testing.T) {
	raw, err := os.ReadFile("testdata/real_playlist.m3u8")
	if err != nil {
		t.Fatalf("fixture: %v", err)
	}
	base, _ := url.Parse("https://v.fengbao14.com/video/JOJOdeqimiaomaoxianbiaomayelang/d097a2328f0a/index.m3u8")
	m, err := ParseMedia(string(raw), base)
	if err != nil {
		t.Fatalf("ParseMedia: %v", err)
	}
	out, rep := Filter(m, FilterOptions{Keywords: []string{"adjump"}})
	if rep.Segments != 485 || rep.Kept != 476 || rep.Dropped != 9 {
		t.Fatalf("report = %+v, want 485/476/9", rep)
	}
	if math.Abs(rep.SourceDuration-1452.68) > 0.05 || math.Abs(rep.KeptDuration-1426.92) > 0.05 {
		t.Fatalf("durations = %v/%v", rep.SourceDuration, rep.KeptDuration)
	}
	for _, it := range out.Items {
		if it.Segment != nil && strings.Contains(it.Segment.URI, "/adjump/") {
			t.Fatalf("ad segment survived: %s", it.Segment.URI)
		}
	}
	if strings.Count(out.String(), "#EXT-X-DISCONTINUITY") != 0 {
		t.Fatalf("orphan discontinuity left:\n%s", out.String())
	}
}

func TestFilterKeepsEverythingWhenMostSegmentsLookLikeAds(t *testing.T) {
	base, _ := url.Parse("https://example.com/a/index.m3u8")
	m, _ := ParseMedia("#EXTM3U\n#EXTINF:1,\n/cdn/0.ts\n#EXTINF:1,\n/cdn/1.ts\n#EXTINF:1,\n/cdn/2.ts\n#EXT-X-ENDLIST", base)
	out, rep := Filter(m, FilterOptions{Keywords: []string{"adjump"}})
	if rep.Dropped != 0 || len(rep.Warnings) != 1 || rep.Warnings[0] != WarningRuleMismatch {
		t.Fatalf("report = %+v, want nothing dropped with warning", rep)
	}
	if len(out.Items) != len(m.Items) {
		t.Fatalf("playlist changed: %d items, want %d", len(out.Items), len(m.Items))
	}
}
```

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./internal/domain/hls/ -run TestFilter -v`
Expected: FAIL，`undefined: Filter`

- [ ] **Step 3: 实现过滤**

判定：分片 URI 的目录（`path.Dir`，忽略 query）与 `m.Base` 的目录不同 → 广告；或 URI 小写后包含任一关键词 → 广告。统计 `Segments`/`Kept`/`Dropped` 和两段时长和。若 `Dropped*2 > Segments`，返回原 `m` 的副本、`Dropped=0`、`Kept=Segments`，并加 `WarningRuleMismatch`。`#EXT-X-DISCONTINUITY` 的清理规则：在原列表里它前后最近的分片只要有一段被删，这个标记就删掉；前后都保留则标记保留。

- [ ] **Step 4: 跑测试确认通过**

Run: `go test ./internal/domain/hls/ -v`
Expected: PASS（Task 1 的测试同时保持绿）

- [ ] **Step 5: 提交**

```bash
git add internal/domain/hls/
git commit -m "添加广告分片判定与过滤，含规则失效回退"
```

---

### Task 3: 用例层与两个 repo 实现

**Files:**
- Create: `internal/usecase/hlsfilter/service.go`
- Create: `internal/usecase/hlsfilter/service_test.go`
- Create: `internal/repo/memsession/store.go`
- Create: `internal/repo/memsession/store_test.go`
- Create: `internal/repo/remoteplaylist/fetcher.go`
- Create: `internal/repo/remoteplaylist/fetcher_test.go`

**Interfaces:**
- Consumes: `hls.ParseMedia`、`hls.ParseMaster`、`hls.BestVariant`、`hls.IsMaster`、`hls.Filter`、`hls.Report`
- Produces（`package hlsfilter`）:
  - `type PlaylistSource interface { Fetch(ctx context.Context, rawURL string) ([]byte, *url.URL, error) }`
  - `type SessionStore interface { Save(Session); Get(id string) (Session, bool) }`
  - `type Launcher interface { Open(rawURL string) error }`
  - `type Session struct { ID, SourceURL string; Playlist []byte; CreatedAt time.Time }`
  - `type Result struct { ID string; PlayURL string; Stats hls.Report }`
  - `func New(src PlaylistSource, store SessionStore, launcher Launcher, baseURL string, now func() time.Time) *Service`
  - `func (s *Service) Create(ctx context.Context, rawURL string) (Result, error)`
  - `func (s *Service) Playlist(id string) ([]byte, error)`
  - `func (s *Service) Open(rawURL string) error`（只校验 scheme 是 http/https，再交 `Launcher`）
  - 哨兵错误：`ErrBadURL`、`ErrUpstream`、`ErrInvalidPlaylist`、`ErrNotFound`、`ErrUnsupported`、`ErrPlayerUnavailable`
  - `package memsession`: `func New(ttl time.Duration, now func() time.Time) *Store`，实现 `Save`/`Get`
  - `package remoteplaylist`: `func New(client *http.Client) *Fetcher`，`func (f *Fetcher) Fetch(ctx context.Context, rawURL string) ([]byte, *url.URL, error)`

- [ ] **Step 1: 写失败测试**

```go
type fakeSource struct{ body []byte; final *url.URL; err error; calls int }

func (f *fakeSource) Fetch(context.Context, string) ([]byte, *url.URL, error) {
	f.calls++
	return f.body, f.final, f.err
}

type fakeLauncher struct{ opened []string }

func (f *fakeLauncher) Open(u string) error { f.opened = append(f.opened, u); return nil }

func TestCreateFiltersAndStoresSession(t *testing.T) {
	base, _ := url.Parse("https://example.com/v/index.m3u8")
	src := &fakeSource{body: []byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:3,\n/video/adjump/time/1.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"), final: base}
	store := memsession.New(time.Hour, time.Now)
	svc := New(src, store, &fakeLauncher{}, "http://127.0.0.1:12138", time.Now)

	res, err := svc.Create(context.Background(), "https://example.com/v/index.m3u8")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if res.Stats.Segments != 3 || res.Stats.Dropped != 1 {
		t.Fatalf("stats = %+v", res.Stats)
	}
	if res.PlayURL != "http://127.0.0.1:12138/hls/"+res.ID+"/index.m3u8" {
		t.Fatalf("playUrl = %q", res.PlayURL)
	}
	body, err := svc.Playlist(res.ID)
	if err != nil {
		t.Fatalf("Playlist: %v", err)
	}
	if bytes.Contains(body, []byte("adjump")) || !bytes.Contains(body, []byte("https://example.com/v/0000000.ts")) {
		t.Fatalf("playlist body:\n%s", body)
	}
}

func TestCreateErrors(t *testing.T) {
	base, _ := url.Parse("https://example.com/v/index.m3u8")
	cases := []struct {
		name string
		url  string
		src  *fakeSource
		want error
	}{
		{"bad scheme", "ftp://example.com/x.m3u8", &fakeSource{final: base}, ErrBadURL},
		{"upstream fails", "https://example.com/v/index.m3u8", &fakeSource{err: errors.New("boom")}, ErrUpstream},
		{"not a playlist", "https://example.com/v/index.m3u8", &fakeSource{body: []byte("<html>"), final: base}, ErrInvalidPlaylist},
		{"live stream", "https://example.com/v/index.m3u8", &fakeSource{body: []byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n"), final: base}, ErrUnsupported},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			svc := New(tc.src, memsession.New(time.Hour, time.Now), &fakeLauncher{}, "http://127.0.0.1:12138", time.Now)
			if _, err := svc.Create(context.Background(), tc.url); !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestPlaylistUnknownSession(t *testing.T) {
	svc := New(&fakeSource{}, memsession.New(time.Hour, time.Now), &fakeLauncher{}, "http://127.0.0.1:12138", time.Now)
	if _, err := svc.Playlist("nope"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
}

type scriptedSource struct {
	calls        int
	urls         []string
	master, media []byte
}

func (s *scriptedSource) Fetch(_ context.Context, u string) ([]byte, *url.URL, error) {
	s.calls++
	s.urls = append(s.urls, u)
	if s.calls == 1 {
		final, _ := url.Parse("https://example.com/v/index.m3u8")
		return s.master, final, nil
	}
	final, _ := url.Parse("https://example.com/v/high/index.m3u8")
	return s.media, final, nil
}

func TestCreateFollowsMasterPlaylist(t *testing.T) {
	src := &scriptedSource{
		master: []byte("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nhigh/index.m3u8\n"),
		media:  []byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"),
	}
	svc := New(src, memsession.New(time.Hour, time.Now), &fakeLauncher{}, "http://127.0.0.1:12138", time.Now)
	res, err := svc.Create(context.Background(), "https://example.com/v/index.m3u8")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if src.calls != 2 || src.urls[1] != "https://example.com/v/high/index.m3u8" {
		t.Fatalf("fetches = %d %v", src.calls, src.urls)
	}
	if res.Stats.Segments != 2 || res.Stats.Dropped != 0 {
		t.Fatalf("stats = %+v", res.Stats)
	}
}
```

同时给 `memsession` 写过期测试（存一个 TTL 1 秒的会话，把 `now` 推到 2 秒后 `Get` 应返回 `false`），给 `remoteplaylist` 用 `httptest` 写两个测试：正常返回 body 与最终 URL；响应体超过 4 MB 时报错。

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./internal/usecase/hlsfilter/ ./internal/repo/... -v`
Expected: FAIL，编译错误

- [ ] **Step 3: 实现三个包**

`Create`：解析 URL → 只允许 http/https → `Fetch` → `IsMaster` 时取 `BestVariant` 再 `Fetch` 一次 → `ParseMedia` → `EndList` 为 false 返回 `ErrUnsupported` → `Filter` → 生成 12 字节随机数 base32 id → `Save` → 返回 `Result`。`Playlist` 直接取存储里的字节。`remoteplaylist.Fetch` 用注入的 client，设置 `User-Agent` 为 Chrome 串、`Referer` 为源站 origin，`io.LimitReader` 限制 4 MB，读满上限即报错。

- [ ] **Step 4: 跑测试确认通过**

Run: `go test ./internal/usecase/hlsfilter/ ./internal/repo/... -v`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add internal/usecase/hlsfilter internal/repo/memsession internal/repo/remoteplaylist
git commit -m "添加去广告用例与内存会话、远程播放列表拉取"
```

---

### Task 4: gin 路由、CORS 与组装

**Files:**
- Create: `api/hls.go`
- Create: `api/cors.go`
- Create: `api/hls_test.go`
- Modify: `api/router.go`
- Modify: `api/router_test.go`
- Modify: `main_test.go`
- Modify: `main.go`
- Create: `internal/platform/player/player_darwin.go`
- Create: `internal/platform/player/player_stub.go`

**Interfaces:**
- Consumes: Task 3 的 `*hlsfilter.Service`、`hlsfilter.Err*`、`hls.Report`
- Produces:
  - `type Deps struct { HLS *hlsfilter.Service }`
  - `func NewRouter(web http.Handler, deps Deps) *gin.Engine`
  - 路由：`POST /api/hls/sessions`、`POST /api/hls/open`、`GET /hls/:id/index.m3u8`
  - `package player`: `func New() *Launcher`，`func (*Launcher) Open(rawURL string) error`（darwin 下 `exec.Command("open", "-a", "IINA", rawURL).Run()`；其他平台返回 `hlsfilter.ErrPlayerUnavailable` 对应的错误，见 Step 3 说明）

- [ ] **Step 1: 写失败测试**

```go
func TestCreateSessionEndpoint(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("#EXTM3U\n#EXTINF:2,\n0000000.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:3,\n/video/adjump/time/1.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n0000001.ts\n#EXT-X-ENDLIST\n"))
	}))
	defer upstream.Close()

	store := memsession.New(time.Hour, time.Now)
	svc := hlsfilter.New(remoteplaylist.New(upstream.Client()), store, &stubLauncher{}, "http://127.0.0.1:12138", time.Now)
	engine := NewRouter(http.NotFoundHandler(), Deps{HLS: svc})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/hls/sessions", strings.NewReader(`{"url":"`+upstream.URL+`/index.m3u8"}`))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	var body struct {
		ID      string   `json:"id"`
		PlayURL string   `json:"playUrl"`
		Stats   struct{ Segments, Dropped, Kept int }
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Stats.Segments != 3 || body.Stats.Dropped != 1 || body.Stats.Kept != 2 {
		t.Fatalf("stats = %+v", body.Stats)
	}

	// 播放列表接口返回过滤后的内容，分片是源站绝对地址。
	rec = httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/hls/"+body.ID+"/index.m3u8", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("playlist status = %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/vnd.apple.mpegurl" {
		t.Fatalf("content-type = %q", ct)
	}
	if strings.Contains(rec.Body.String(), "adjump") || !strings.Contains(rec.Body.String(), upstream.URL+"/0000000.ts") {
		t.Fatalf("playlist body:\n%s", rec.Body.String())
	}
}

func TestCORSPreflightAndErrors(t *testing.T) {
	// OPTIONS /api/hls/sessions 带 Origin 应返回 204 且带 Access-Control-Allow-Origin: *
	// POST 非 JSON body 返回 400 bad_url
	// GET /hls/unknown/index.m3u8 返回 404 not_found
}

type stubLauncher struct{ err error }

func (s *stubLauncher) Open(string) error { return s.err }
```

`main_test.go` 与 `router_test.go` 里的 `NewRouter(web)` 调用改成 `NewRouter(web, Deps{})`；`main_test.go` 用真实依赖构造一个 `*hlsfilter.Service`（`remoteplaylist.New(client)`、`memsession.New(time.Hour, time.Now)`、`player.New()`）。

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./api/ -v`
Expected: FAIL，`undefined: Deps` 或参数数量不匹配

- [ ] **Step 3: 实现路由与错误映射**

`api/cors.go` 写中间件：设置 `Access-Control-Allow-Origin: *`、`Access-Control-Allow-Methods: GET, POST, OPTIONS`、`Access-Control-Allow-Headers: Content-Type`，`OPTIONS` 直接 `204`。挂在 `/api` 分组上。

`api/hls.go`：`POST /api/hls/sessions` 用 `ShouldBindJSON` 取 `Url`，调 `svc.Create`，成功 `201` 返回 `{id, playUrl, stats}`；错误用 `errors.Is` 映射：`ErrBadURL`→400、`ErrUpstream`→502、`ErrInvalidPlaylist`→422、`ErrUnsupported`→422、其余→500。`GET /hls/:id/index.m3u8` 调 `svc.Playlist`，`ErrNotFound`→404，成功用 `c.Data(200, "application/vnd.apple.mpegurl", body)`。`POST /api/hls/open` 调 `svc.Open`，`ErrBadURL`→400、`ErrPlayerUnavailable`→501。错误响应统一 `{"error":{"code":"...","message":"..."}}`。

`main.go`：构造 `http.Client{Timeout: 15s}`、`remoteplaylist.New`、`memsession.New(6*time.Hour, time.Now)`、`hlsfilter.New(..., "http://127.0.0.1:12138", time.Now)`、`player.New()`，传给 `api.NewRouter(assetHandler, api.Deps{HLS: svc})`。

`player.Open` 在非 darwin 平台返回 `hlsfilter.ErrPlayerUnavailable`（`fmt.Errorf("%w: IINA is macOS only", hlsfilter.ErrPlayerUnavailable)`）。为不让 `internal/platform` 反向依赖 `usecase`，把 `ErrPlayerUnavailable` 定义在 `hlsfilter`，`player` 包 import 它——platform 是外层，允许依赖内层的错误值。

- [ ] **Step 4: 跑测试确认通过**

Run: `go test ./... -v`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add api/ main.go main_test.go internal/platform/player/
git commit -m "添加去广告 HTTP 接口、CORS 与 IINA 启动"
```

---

### Task 5: 前端工具页

**Files:**
- Create: `frontend/src/lib/hls-api.ts`
- Create: `frontend/src/components/tools/hls-clean.tsx`
- Modify: `frontend/src/tools/registry.ts`
- Modify: `frontend/src/routes/tools/$toolId.tsx`
- Modify: `frontend/src/components/layout/app-shell.tsx`
- Modify: `frontend/src/config/app.ts`
- 由 `pnpm dlx shadcn@latest add sonner card badge` 生成：`frontend/src/components/ui/sonner.tsx`、`card.tsx`、`badge.tsx`

**Interfaces:**
- Consumes: Task 4 的三个接口
- Produces:
  - `frontend/src/lib/hls-api.ts`：`type Stats = { segments: number; kept: number; dropped: number; sourceDuration: number; keptDuration: number; warnings: string[] }`、`async function createSession(url: string): Promise<{ id: string; playUrl: string; stats: Stats }>`、`async function openInIINA(url: string): Promise<void>`，都抛 `Error(message)`，message 取自后端 `error.message`，网络失败时用固定文案
  - `registry.ts`：`Tool` 增加 `component?: ComponentType`，新增条目 `{ id: 'hls-clean', name: '视频去广告', description: '过滤 m3u8 里的插播广告分片，交给 IINA 播放', group: '媒体', icon: Scissors, component: HLSClean }`
  - `app.ts`：`export const API_BASE = 'http://127.0.0.1:12138'`

- [ ] **Step 1: 加 shadcn 组件**

Run: `cd frontend && pnpm dlx shadcn@latest add sonner card badge`
Expected: 三个 ui 组件落盘，无交互提示

- [ ] **Step 2: 写接口封装与页面**

`hls-api.ts` 用 `fetch(API_BASE + '/api/hls/sessions')`。页面用 `useState` 管 `url`/`loading`/`result`，提交时禁用按钮并显示转圈，成功渲染统计卡片（`card` + `badge`）、可复制的播放地址（`input` + 复制按钮，`navigator.clipboard.writeText`）、「用 IINA 播放」按钮调 `openInIINA`；失败 `toast.error` 并在结果区保留错误文本。非 macOS（`!navigator.userAgent.includes('Mac')`）隐藏播放按钮。时长格式化为 `m:ss`。

- [ ] **Step 3: 接入注册表与路由**

`$toolId.tsx` 里 `tool.component` 存在则 `const Tool = tool.component; return <Tool />`，否则保留现有占位。`AppShell` 里挂 `<Toaster />`。shadcn 的 sonner 模板默认接 next-themes，本项目没有主题切换，去掉那层依赖，直接渲染 `<Toaster />`；如果 `pnpm dlx` 往 package.json 里加了 next-themes，删掉它。

- [ ] **Step 4: 类型检查与格式化**

Run: `cd frontend && pnpm typecheck && pnpm format`
Expected: 无 TS 错误；Biome 只报格式改动并原地修好

- [ ] **Step 5: 构建并提交**

Run: `cd frontend && pnpm build`
Expected: 构建成功

```bash
git add frontend/ 
git commit -m "添加视频去广告工具页与 IINA 播放入口"
```

---

### Task 6: 端到端验收

**Files:**
- 无新增文件

- [ ] **Step 1: 起应用**

Run: `wails3 dev`（后台），等窗口出现
Expected: 无启动错误，侧边栏出现「媒体 → 视频去广告」

- [ ] **Step 2: 用真实地址验证接口**

```bash
curl -s -X POST http://127.0.0.1:12138/api/hls/sessions \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://v.fengbao14.com/video/JOJOdeqimiaomaoxianbiaomayelang/d097a2328f0a/index.m3u8"}'
```
Expected: `201`，`stats.segments=485`、`kept=476`、`dropped=9`、`sourceDuration≈1452.7`

- [ ] **Step 3: 验证过滤后的流时长**

用上一步的 `playUrl` 跑 `ffprobe -v error -show_entries format=duration -of csv=p=0 <playUrl>`。
Expected: 约 `1427` 秒（23:47），比源少约 26 秒。若仍是 1452 秒说明广告没删掉。

- [ ] **Step 4: 验证 IINA 打开**

点页面「用 IINA 播放」，或 `open -a IINA <playUrl>`。
Expected: IINA 开始播放；拖到 4:50–5:10 之间没有广告画面，总时长 23:47

- [ ] **Step 5: 收尾检查**

Run: `go test ./... && cd frontend && pnpm typecheck && pnpm format`
Expected: 全绿、无格式改动

```bash
git add -A
git commit -m "完成视频去广告工具验收"
```
