# 暴风资源订阅工具实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Unfurl 里加一个「暴风资源订阅」工具：贴详情页链接，解析出剧名和每集 m3u8，本机保存，能更新、删除、下载一份条目平铺的 m3u，每条播放时走现有过滤接口去广告。

**Architecture:** domain 层把详情页 HTML 解析成标题和集数；usecase 负责增删改查、更新、导出 m3u、调保存接口；repo 用 JSON 文件持久化；platform 用 Wails 原生保存对话框；api 暴露六个路由并登记协议；前端一个工具页，SWR 拉列表，动作走 request。

**Tech Stack:** Go 1.26 / gin / Wails v3.1.0 / `golang.org/x/net/html`（已有模块）/ React 19 / TanStack Router / shadcn + Base UI / Tailwind v4 / SWR

**Spec:** `docs/superpowers/specs/2026-12-05-fengbao-subscription-design.md`

> **实施改定（2026-12-05，用户要求）**：下载最终是双路径：Wails 里 `POST /api/fengbao/subscriptions/:id/save` 走原生保存对话框，非 Wails 直接打开 `GET .../playlist.m3u`。`internal/platform/filesaver` 保留；下载 Dialog 删除；`http.ts` 加 `timeoutMs`（保存用 5 分钟）。Task 6 的探针以 save（JSON）和 playlist.m3u（raw）两个为准。以设计文档 §4.3/§5.6 为准。

## Global Constraints

- 分层方向：`domain` 不 import `usecase`/`api`/`repo`；`usecase` 只依赖 `domain` 和自己声明的接口；`repo`/`platform` 实现接口；`api` 只做协议转换；组装只在 `main.go`。
- 包注释与导出标识符用英文；注释用中文。
- Go 不新增第三方模块。HTML 解析用 go.mod 里已有的 `golang.org/x/net/html`，加 import 后 `go mod tidy` 把它从 indirect 提升为 direct。
- 平台只有 macOS 和 Windows；保存对话框两边都由 Wails 提供，不写 stub。
- 服务地址保持 `:12138`；m3u 里的地址用 `http://127.0.0.1:12138`。
- m3u 一条一集，顺序和页面一致；不写 logo、`group-title`、`tvg-id`、`tvg-name`、`catchup`、`x-tvg-url`。
- 失败响应必须是 `{"error":{"code","message"}}`；新路由全部登记到 `api/protocol_test.go`。
- 前端状态来自接口的走 SWR；用户动作走 `request<T>` 加局部 loading；成功不弹 toast，错误才提示。
- 前端改完必须 `cd frontend && pnpm format`；每个任务结束时 `go test ./...` 绿，前端任务至少 `pnpm typecheck` 绿。

## Review Focus

1. **页面没有 `bfzym3u8` 区块**（页面改版、返回 200 的拦截页、只有其他线路）：必须 422，已有集数一条不删，订阅保持可下载。真正的 HTTP 403 是上游抓取失败，按设计走 502。
2. **`value` 里的 HTML 实体、相对地址、空名称、非 http 地址**：要正确解码、按最终 URL 解析、回退 `第N集`、跳过非法地址，不能 panic，也不能把整个页面判成失败。
3. **更新失败/页面 404**：旧集数、旧名称、`updatedAt` 都不变；只有成功解析才替换。
4. **导出的 m3u**：无 logo、无 `group-title`、条目顺序和页面一致、URL 正确编码、结尾有换行；文件名里的 `/ : * ?` 等字符要清洗。
5. **保存对话框取消/写失败/用户操作超时**：取消返回空 path 且不算错误；写失败 500 `subscription_save_failed`；下载请求超时放宽到 5 分钟，避免用户在对话框里停留时前端先报超时。
6. **存储文件损坏**：不覆盖原文件，方法返回错误；不能悄悄清空用户订阅。
7. **协议探针**：创建返回 201 能被接受；列表端点没有可构造的失败请求，标记跳过；带 `:id` 的路由失败用例换成不存在的 ID；路由模板和具体 ID 比较前要归一化。

---

### Task 1: 远程抓取器改名 remotehttp

**Files:**
- Move: `internal/repo/remoteplaylist/fetcher.go` → `internal/repo/remotehttp/fetcher.go`
- Move: `internal/repo/remoteplaylist/fetcher_test.go` → `internal/repo/remotehttp/fetcher_test.go`
- Modify: `main.go:16`, `main.go:115`
- Modify: `main_test.go:16`, `main_test.go:78`
- Modify: `api/fengbao_test.go:13`, `api/fengbao_test.go:28`

**Interfaces:**
- Consumes: 无
- Produces:
  - `remotehttp.New(client *http.Client) *Fetcher`
  - `remotehttp.NewClient(timeout time.Duration) *http.Client`
  - `(*remotehttp.Fetcher).Fetch(ctx context.Context, rawURL string) ([]byte, *url.URL, error)`

- [ ] **Step 1: 移动并改名**

```bash
mkdir -p internal/repo/remotehttp
git mv internal/repo/remoteplaylist/fetcher.go internal/repo/remotehttp/fetcher.go
git mv internal/repo/remoteplaylist/fetcher_test.go internal/repo/remotehttp/fetcher_test.go
```

把两个文件的 `package remoteplaylist` / `package remoteplaylist_test` 改成 `remotehttp`，import 路径改成 `local/unfurl/internal/repo/remotehttp`。把包注释从「fetches HLS playlists」改成「fetches remote documents (playlists and HTML pages)」，行为不动。

- [ ] **Step 2: 更新调用方**

`main.go`、`main_test.go`、`api/fengbao_test.go` 里的 import 和 `remoteplaylist.New` 全换成 `remotehttp`。

- [ ] **Step 3: 跑测试**

Run: `go test ./...`
Expected: 全绿，与改动前一致。

- [ ] **Step 4: 提交**

```bash
git add -A
git commit -m "refactor: 远程抓取器改名 remotehttp，页面和播放列表共用"
```

---

### Task 2: 详情页解析（domain）

**Files:**
- Create: `internal/domain/bfzy/page.go`
- Create: `internal/domain/bfzy/page_test.go`
- Create: `internal/domain/bfzy/testdata/detail_161114.html`
- Modify: `go.mod` / `go.sum`（`go mod tidy` 后 `golang.org/x/net` 变 direct）

**Interfaces:**
- Consumes: 无
- Produces:
  - `type Episode struct { Name string; URL string }`
  - `type Page struct { Title string; Episodes []Episode }`
  - `var ErrNoPlaylist = errors.New("no bfzym3u8 playlist")`
  - `func Parse(body []byte, pageURL *url.URL) (Page, error)`

- [ ] **Step 1: 存真实页面夹具**

```bash
curl -fsSL 'https://bfzy5.tv/index.php/vod/detail/id/161114.html' \
  -o internal/domain/bfzy/testdata/detail_161114.html
```

确认文件里有 `<title>背后 第二季详情介绍` 和 `class="playlist wbox bfzym3u8"`。

- [ ] **Step 2: 写失败测试**

`TestParseRealPage`：读夹具，`Parse` 后断言：

```go
page.Title == "背后 第二季"
len(page.Episodes) == 27
page.Episodes[0] == bfzy.Episode{
    Name: "20260905长播客",
    URL:  "https://v.fengbao14.com/video/beihoudierji/6f587f31d5be/index.m3u8",
}
page.Episodes[26] == bfzy.Episode{
    Name: "20261205第14期",
    URL:  "https://v.fengbao14.com/video/beihoudierji/18829d1a913f/index.m3u8",
}
```

`TestParseTitleFallbacks`：表驱动，页面 URL 随意，`<title>` 分别为：

- `某剧详情介绍-某剧在线观看-某剧高清资源 - 暴风资源` → `某剧`
- `某剧在线观看-某剧高清资源 - 暴风资源` → `某剧`
- `某剧 - 暴风资源` → `某剧`
- 空 title → `""`

`TestParseResolvesRelativeURLsAndEntities`：页面 URL `https://example.com/vod/detail/1.html`，`bfzym3u8` 区块里放四条：

```html
<input name="copy_bfzym3u8[]" value="第1集$../v/1/index.m3u8?a=1&amp;b=2">
<input name="copy_bfzym3u8[]" value="$https://cdn.example.com/2.m3u8">
<input name="copy_bfzym3u8[]" value="坏条目">
<input name="copy_bfzym3u8[]" value="第4集$ftp://example.com/4.m3u8">
```

期望两条：`第1集` → `https://example.com/vod/v/1/index.m3u8?a=1&b=2`；`第2集` → `https://cdn.example.com/2.m3u8`。后两条跳过。

`TestParseRejectsPageWithoutPlaylist`：没有 `bfzym3u8` 区块、区块里没有 input、所有 value 都非法，三种都应 `errors.Is(err, bfzy.ErrNoPlaylist)`。

`TestParseIgnoresOtherSources`：一个 `playlist wbox other` 区块里有 input，不应被采纳。

- [ ] **Step 3: 跑测试确认失败**

Run: `go test ./internal/domain/bfzy -v`
Expected: FAIL，`undefined: Parse` 或 `ErrNoPlaylist`。

- [ ] **Step 4: 实现**

`page.go` 要点：

- `html.Parse(bytes.NewReader(body))`，DFS 找第一个 `div`，其 `class` 按空白切分后同时含 `playlist`、`wbox`、`bfzym3u8`。
- 在该子树里找 `input`，`name == "copy_bfzym3u8[]"`，读 `value`。
- `strings.Cut(value, "$")`；没有 `$` 跳过。名称 `strings.TrimSpace`，空则 `fmt.Sprintf("第%d集", len(eps)+1)`。URL 去空白后按 `pageURL.ResolveReference` 解析；scheme 只留 http/https。
- `ErrNoPlaylist` 用于「没找到区块」「区块里没有合法条目」两种情况。
- 标题：第一个 `<title>` 的文本，依次尝试截到 `详情介绍`、`在线观看`、最后一个 ` - ` 之前，返回 trim 后的结果。
- 去掉开头的 UTF-8 BOM（`bytes.TrimPrefix(body, []byte("\xef\xbb\xbf"))`）。

- [ ] **Step 5: 跑测试确认通过**

Run: `go test ./internal/domain/bfzy -v`
Expected: PASS。

- [ ] **Step 6: 整理依赖并全量测试**

Run: `go mod tidy && go test ./...`
Expected: `go.mod` 里 `golang.org/x/net v0.60.0` 不再带 `// indirect`；全绿。

- [ ] **Step 7: 提交**

```bash
git add internal/domain/bfzy go.mod go.sum
git commit -m "feat: 解析暴风资源详情页的标题和 bfzym3u8 集数"
```

---

### Task 3: 订阅用例（usecase）

**Files:**
- Create: `internal/usecase/subscription/service.go`
- Create: `internal/usecase/subscription/service_test.go`

**Interfaces:**
- Consumes: `bfzy.Parse`、`bfzy.Episode`、`bfzy.Page`
- Produces:

```go
type Subscription struct {
    ID        string
    Name      string
    URL       string
    Episodes  []bfzy.Episode
    CreatedAt time.Time
    UpdatedAt time.Time
}

type PageSource interface {
    Fetch(ctx context.Context, rawURL string) ([]byte, *url.URL, error)
}

type Store interface {
    List() ([]Subscription, error)
    Get(id string) (Subscription, bool, error)
    Put(Subscription) error
    Delete(id string) (bool, error)
}

type FileSaver interface {
    Save(suggestedName string, content []byte) (path string, cancelled bool, err error)
}

var (
    ErrBadURL      = errors.New("invalid url")
    ErrUpstream    = errors.New("upstream request failed")
    ErrInvalidPage = errors.New("invalid page")
    ErrDuplicate   = errors.New("duplicate subscription")
    ErrNotFound    = errors.New("subscription not found")
    ErrSaveFailed  = errors.New("save file failed")
)

func New(source PageSource, store Store, saver FileSaver, baseURL string) *Service
func (s *Service) List() ([]Subscription, error)
func (s *Service) Add(ctx context.Context, pageURL string) (Subscription, error)
func (s *Service) Update(ctx context.Context, id, name, pageURL string) (Subscription, error)
func (s *Service) Refresh(ctx context.Context, id string) (Subscription, error)
func (s *Service) Delete(id string) error
func (s *Service) Export(id string) ([]byte, string, error)
func (s *Service) Download(id string) (path string, cancelled bool, err error)
```

- [ ] **Step 1: 写测试替身和失败测试**

测试文件里定义 `fakeSource`（body/final/err/calls）、`fakeStore`（map/err）、`fakeSaver`（path/cancelled/err），以及 `pageHTML(title string, eps ...string) []byte` 生成合法详情页。

测试名和断言：

- `TestAddParsesPageAndStores`：page title `某剧`，一条 `第1集$https://cdn/1.m3u8`；返回的 `Name == "某剧"`，`ID` 以 `sub_` 开头，`EpisodeCount` 由 `len(Episodes)` 决定，store 里有一条，`CreatedAt`/`UpdatedAt` 非零。
- `TestAddDefaultsNameWhenPageTitleEmpty`：title 空 → `暴风资源订阅`。
- `TestAddRejectsBadURL`：`ftp://…`、空串 → `ErrBadURL`，source 没被调用。
- `TestAddMapsUpstreamError`：source 返回错误 → `ErrUpstream`。
- `TestAddMapsInvalidPage`：source 返回无播放区块的 HTML → `ErrInvalidPage`。
- `TestAddRejectsDuplicateURL`：store 里已有同 URL → `ErrDuplicate`。
- `TestUpdateOnlyNameDoesNotFetch`：source.calls 不变，episodes 和 `UpdatedAt` 不变，name 变了。
- `TestUpdateURLReparsesAndUpdatesTimestamp`：旧时间设为 `time.Now().Add(-time.Hour)`；新 episodes 生效，`UpdatedAt` 晚于旧值，source.calls == 1。
- `TestUpdateFailureKeepsOldRecord`：URL 换成会报错的页面 → 返回错误，store 里的旧 name/URL/episodes/UpdatedAt 全不变。
- `TestRefreshReplacesEpisodesKeepsName`：name 是用户改过的，episodes 换成新的，name 不变。
- `TestRefreshFailureKeepsEpisodes`：返回错误，旧 episodes 保留。
- `TestDeleteMissing`：`ErrNotFound`。
- `TestExportPlainList`：两条 episode，期望精确等于：

```text
#EXTM3U
#EXTINF:-1,第一集
http://127.0.0.1:12138/api/fengbao/playlist?url=https%3A%2F%2Fexample.com%2F1.m3u8
#EXTINF:-1,第二集
http://127.0.0.1:12138/api/fengbao/playlist?url=https%3A%2F%2Fexample.com%2F2.m3u8
```

文件名 `剧名.m3u`。确认输出里没有 `group-title`、`tvg-logo`。

- `TestExportSanitizesFilename`：name `a/b:c*d?e` → 文件名不含 `/ : * ?`，以 `.m3u` 结尾。
- `TestExportReplacesNewlinesInNames`：episode name 含 `\n` 时，输出仍是一条一行。
- `TestDownloadSavesContent`：fakeSaver 收到 content 和 `<name>.m3u`，返回 path；`cancelled == false`。
- `TestDownloadCancel`：fakeSaver 返回 `("", true, nil)`，不报错。
- `TestDownloadSaveFailure`：fakeSaver 返回错误 → `errors.Is(err, ErrSaveFailed)`。

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./internal/usecase/subscription -v`
Expected: FAIL，类型/方法未定义。

- [ ] **Step 3: 实现**

要点：

- `New` 里 `baseURL = strings.TrimSuffix(baseURL, "/")`。
- URL 校验只认 http/https 且 Host 非空；`Add`/`Update` 先 `strings.TrimSpace`。
- `fetchPage`：`source.Fetch` 错误包 `ErrUpstream`；`bfzy.Parse` 错误包 `ErrInvalidPage`。
- `Add` 生成 ID：`crypto/rand` 8 字节 → `hex.EncodeToString` → `sub_` 前缀；失败返回错误。时间用 `time.Now()`。
- 查重按 `URL` 字符串完全相等；`Update` 排除自己。
- `Update`：`name == ""` 保留旧名；`pageURL == ""` 保留旧链接；只有重新解析成功才动 episodes 和 `UpdatedAt`；任何失败都不 `Put`。
- `Refresh`：name 不动。
- `Export`：`#EXTINF:-1,` + 名称（`\r`/`\n` 换空格）；URL 用 `s.playURL`；`url.QueryEscape`。
- 文件名：把 `\/:*?"<>|` 和控制字符换成 `_`，trim 空格和点，空则 `暴风资源订阅`，截到 100 个 rune。
- `Download`：先 `Export`，再 `saver.Save(filename, content)`；`err != nil` 包 `ErrSaveFailed`。

- [ ] **Step 4: 跑测试确认通过**

Run: `go test ./internal/usecase/subscription -v`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add internal/usecase/subscription
git commit -m "feat: 订阅增删改查、更新和 m3u 导出用例"
```

---

### Task 4: JSON 文件存储（repo）

**Files:**
- Create: `internal/repo/subscriptions/store.go`
- Create: `internal/repo/subscriptions/store_test.go`

**Interfaces:**
- Consumes: `subscription.Subscription`、`subscription.Episode`、`subscription.Store`
- Produces:
  - `func NewStore(path string) *Store`
  - `(*Store) List() ([]subscription.Subscription, error)`
  - `(*Store) Get(id string) (subscription.Subscription, bool, error)`
  - `(*Store) Put(subscription.Subscription) error`
  - `(*Store) Delete(id string) (bool, error)`
  - `var _ subscription.Store = (*Store)(nil)`

- [ ] **Step 1: 写失败测试**

用 `t.TempDir()` 下的 `subscriptions.json`：

- `TestStorePersistsAcrossInstances`：`Put` 两条，重新 `NewStore` 后 `List` 还能读到名称、URL、episodes。
- `TestStoreListsNewestFirst`：`CreatedAt` 早的在后。
- `TestStoreDelete`：删除存在的返回 true，再 `Get` 不到；删不存在的返回 false。
- `TestStoreMissingFileIsEmpty`：路径不存在 → 空列表、无错误。
- `TestStoreCorruptFileFailsClosed`：写 `{"version":1,"subscriptions":[`；`List`/`Put` 都返回错误；读完文件字节和写之前一致。
- `TestStoreCreatesParentDirectory`：路径在两层不存在的目录下，`Put` 后文件存在。
- `TestStoreRejectsUnknownVersion`：`{"version":99,...}` → `List` 返回错误。

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./internal/repo/subscriptions -v`
Expected: FAIL，`undefined: NewStore`。

- [ ] **Step 3: 实现**

要点：

- `Store` 持有 `mu sync.Mutex`、`path`、`subs []subscription.Subscription`、`err error`。
- `NewStore`：`os.MkdirAll(filepath.Dir(path), 0o755)`；`os.ReadFile`；`IsNotExist` → 空；JSON 解析失败或 `version` 不是 0/1 → `s.err`，之后所有方法直接返回它。
- 写文件：`json.MarshalIndent(file{Version:1, Subscriptions: …}, "", "  ")` → 写 `path+".tmp"`（0o600）→ `os.Rename`。只有写成功才更新内存。
- `Put` 按 ID upsert；`Delete` 删除并写盘；`List` 返回副本（episodes 切片也复制），按 `CreatedAt` 降序（相等时保持插入顺序，用 `sort.SliceStable`）。
- JSON 的 episodes 用 `bfzy.Episode` 的字段名 `name`/`url`；为存储单独定义 `record` 结构，避免把 usecase 类型直接绑到文件格式。

- [ ] **Step 4: 跑测试确认通过**

Run: `go test ./internal/repo/subscriptions -v`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add internal/repo/subscriptions
git commit -m "feat: 订阅 JSON 文件存储，原子写入并拒绝损坏文件"
```

---

### Task 5: 原生保存对话框（platform）

**Files:**
- Create: `internal/platform/filesaver/saver.go`

**Interfaces:**
- Consumes: 无
- Produces:
  - `func New() *Saver`
  - `(*Saver) Save(suggestedName string, content []byte) (path string, cancelled bool, err error)`

- [ ] **Step 1: 实现**

```go
package filesaver

func (s *Saver) Save(suggestedName string, content []byte) (string, bool, error) {
    path, err := application.Get().Dialog.SaveFile().
        SetFilename(suggestedName).
        AddFilter("M3U 播放列表", "*.m3u").
        PromptForSingleSelection()
    if err != nil {
        return "", false, err
    }
    if path == "" {
        return "", true, nil
    }
    if err := os.WriteFile(path, content, 0o644); err != nil {
        return "", false, err
    }
    return path, false, nil
}
```

- [ ] **Step 2: 编译**

Run: `go build ./... && go vet ./internal/platform/filesaver`
Expected: 通过。对话框依赖 Wails 运行时，不为它写单测；由 Task 9 手工验证。

- [ ] **Step 3: 提交**

```bash
git add internal/platform/filesaver
git commit -m "feat: 用原生保存对话框写 m3u 文件"
```

---

### Task 6: HTTP 接口与协议登记（api）

**Files:**
- Create: `api/subscriptions.go`
- Create: `api/subscriptions_test.go`
- Modify: `api/router.go`（`registerSubscriptionRoutes`）
- Modify: `api/protocol.go`（新 code 常量）
- Modify: `api/protocol_test.go`（探针、覆盖归一化、新 code 触发）

**Interfaces:**
- Consumes: `subscription.Service`、`subscription.Subscription`、`subscription.Err*`
- Produces:
  - `Deps.Subscriptions *subscription.Service`
  - 路由：

```text
GET    /api/fengbao/subscriptions
POST   /api/fengbao/subscriptions
PATCH  /api/fengbao/subscriptions/:id
DELETE /api/fengbao/subscriptions/:id
POST   /api/fengbao/subscriptions/:id/refresh
POST   /api/fengbao/subscriptions/:id/download
```

  - 错误码：`CodeSubscriptionBadURL`、`CodeSubscriptionDuplicate`、`CodeSubscriptionNotFound`、`CodeSubscriptionUpstream`、`CodeSubscriptionInvalidPage`、`CodeSubscriptionSaveFailed`

- [ ] **Step 1: 写 API 测试**

在 `api/subscriptions_test.go` 里定义 `memoryStore`、`fakePageSource`、`fakeSaver` 和 `newTestSubscriptionService()`：

- `memoryStore` 实现 `List/Get/Put/Delete`，初始 seed 一条 ID `probe`、URL `https://example.com/detail`、两条 episode。
- `fakePageSource` 默认返回带 `<title>某剧</title>` 和两条条目的 HTML；可注入 err/body。
- `fakeSaver` 默认返回 `/tmp/某剧.m3u`、false、nil；可注入 cancelled/err。
- `newTestSubscriptionService()` 用内存 store 和上面的假实现构造 `subscription.New(..., "http://127.0.0.1:12138")`。

测试：

- `TestListSubscriptions`：GET → 200，JSON 数组，`episodeCount == 2`，不返回 episodes 字段。
- `TestCreateSubscription`：POST `{"url":"https://example.com/new"}` → 201，name `某剧`，store 多一条。
- `TestCreateRejectsBadURL`：`{"url":"ftp://x"}` → 400 `subscription_bad_url`。
- `TestCreateRejectsDuplicate`：url 用 seed 的 `https://example.com/detail` → 409 `subscription_duplicate`。
- `TestCreateInvalidPage`：source body 无播放区 → 422 `subscription_invalid_page`。
- `TestCreateUpstreamError`：source err → 502 `subscription_upstream_error`。
- `TestUpdateSubscription`：PATCH `{"name":"新名"}` → 200，名称变了，episodes 不变。
- `TestUpdateMissing`：PATCH `/missing` → 404 `subscription_not_found`。
- `TestDeleteSubscription`：DELETE `/probe` → 204，空 body；再 DELETE → 404。
- `TestRefreshSubscription`：POST `/probe/refresh` → 200，episodeCount 变为 fake 的新值。
- `TestDownloadSubscription`：POST `/probe/download` → 200 `{"path":"/tmp/某剧.m3u"}`。
- `TestDownloadCancel`：fakeSaver cancelled → 200 `{"path":""}`。
- `TestDownloadSaveFailed`：fakeSaver err → 500 `subscription_save_failed`。

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./api -run TestListSubscriptions -v`
Expected: FAIL，路由不存在。

- [ ] **Step 3: 实现 handler**

- DTO 字段：`id`、`name`、`url`、`episodeCount`、`createdAt`、`updatedAt`。
- `list` 返回空数组而不是 `null`。
- `create` 用 `ShouldBindJSON`，空 body → 400 `bad_request`。
- `update` 用指针或两个字段都允许缺省；空字符串表示不改。
- `download` 返回 `{"path": ...}`。
- 错误映射函数 `abortWithSubscriptionError`：`ErrBadURL` 400、`ErrDuplicate` 409、`ErrNotFound` 404、`ErrUpstream` 502、`ErrInvalidPage` 422、`ErrSaveFailed` 500，其余 500 `internal_error`。
- `router.go` 加 `registerSubscriptionRoutes(engine, deps)`。

- [ ] **Step 4: 改协议探针框架**

`apiProbe` 增加：

```go
status      int                    // 成功状态，0 表示 200
failurePath string                  // 失败用例路径，空表示同路径
skipFailure bool                   // 没有可构造的失败请求时跳过
```

- 成功 `json` 分支接受 `p.status`（默认 200），不再断言固定 200。
- 失败循环：`skipFailure` 跳过；`failurePath` 非空时换路径。
- 覆盖比较加 `routeKey`：把路径里的 `:参数` 段替换成 `*`，注册表和探针都归一化后再比（`regexp.MustCompile(":[^/]+")`）。
- 探针加（`probe` 是 seed 的 ID；带 `:id` 的失败用例指向不存在的 `missing`，不要靠删除顺序）：

```go
{GET, "/api/fengbao/subscriptions", want: "json", skipFailure: true},
{POST, "/api/fengbao/subscriptions", body: `{"url":"<upstream>/detail"}`, want: "json", status: 201},
{PATCH, "/api/fengbao/subscriptions/probe", body: `{"name":"probe"}`, want: "json"},
{POST, "/api/fengbao/subscriptions/probe/refresh", want: "json", failurePath: missingPath("/refresh")},
{POST, "/api/fengbao/subscriptions/probe/download", want: "json", failurePath: missingPath("/download")},
{DELETE, "/api/fengbao/subscriptions/probe", want: "empty", failurePath: missingPath("")},
```

`missingPath` 返回 `/api/fengbao/subscriptions/missing` + 后缀。

- `newTestEngine` 给 `Deps` 补 `Subscriptions: newTestSubscriptionService()`，让所有既有 fengbao 测试也能构造路由。
- `protocolCodes` 加六个新 code；`TestEveryProtocolCodeIsProduced` 补触发器：
  - `subscription_bad_url`：POST create `ftp://x`。
  - `subscription_duplicate`：POST create seed URL。
  - `subscription_not_found`：DELETE `/missing`。
  - `subscription_upstream_error`：用 page source 返回错误的 service 构造 engine，POST create。
  - `subscription_invalid_page`：用无播放区的 page source，POST create。
  - `subscription_save_failed`：用报错的 saver，POST `/probe/download`。

- [ ] **Step 5: 跑测试**

Run: `go test ./api -v`
Expected: PASS，包含协议覆盖和每个 code 的触发。

- [ ] **Step 6: 提交**

```bash
git add api
git commit -m "feat: 订阅 HTTP 接口与协议登记"
```

---

### Task 7: 组装（main）

**Files:**
- Modify: `main.go`
- Modify: `main_test.go`

**Interfaces:**
- Consumes: `remotehttp`、`subscriptions.NewStore`、`filesaver.New`、`subscription.New`、`api.Deps`
- Produces:
  - `func subscriptionStorePath() string`（`main.go` 内部）
  - `api.Deps{Fengbao: …, Subscriptions: …}`

- [ ] **Step 1: 改 main**

- import `os`、`path/filepath`、`internal/platform/filesaver`、`internal/repo/subscriptions`、`internal/usecase/subscription`。
- `remoteHTTP := remotehttp.New(remotehttp.NewClient(playlistTimeout))`，fengbao 和 subscription 共用。
- `subscriptionStorePath()`：

```go
dir, err := os.UserConfigDir()
if err != nil {
    log.Printf("cannot locate config dir, subscriptions fall back to temp: %v", err)
    dir = os.TempDir()
}
return filepath.Join(dir, "Unfurl", "subscriptions.json")
```

- `subscriptionService := subscription.New(remoteHTTP, subscriptions.NewStore(subscriptionStorePath()), filesaver.New(), httpBaseURL)`。
- `api.Deps{Fengbao: fengbaoService, Subscriptions: subscriptionService}`。

- [ ] **Step 2: 改 main_test 的 Deps**

`newTestFengbaoService` 里的 `remotehttp` 改名同步；`TestHTTPServiceServesFrontendAtRoot` 的 `Deps` 补：

```go
Subscriptions: subscription.New(
    remotehttp.New(remotehttp.NewClient(15*time.Second)),
    subscriptions.NewStore(filepath.Join(t.TempDir(), "subscriptions.json")),
    filesaver.New(),
    "http://127.0.0.1:12138",
),
```

- [ ] **Step 3: 跑测试和构建**

Run: `go test ./... && go build ./...`
Expected: 全绿。

- [ ] **Step 4: 提交**

```bash
git add main.go main_test.go
git commit -m "chore: 组装订阅服务与本地存储"
```

---

### Task 8: 前端工具页

**Files:**
- Create: `frontend/src/tools/fengbao-subscriptions/api.ts`
- Create: `frontend/src/tools/fengbao-subscriptions/fengbao-subscriptions.tsx`
- Create: `frontend/src/tools/fengbao-subscriptions/index.ts`
- Modify: `frontend/src/tools/registry.ts`
- Modify: `frontend/src/lib/http.ts`

**Interfaces:**
- Consumes: `request<T>`、`useSWR`、shadcn 的 Card/Button/Input/Dialog/Skeleton/Tooltip/Separator
- Produces:
  - `type Subscription = { id: string; name: string; url: string; episodeCount: number; createdAt: string; updatedAt: string }`
  - `listSubscriptions(): Promise<Subscription[]>`
  - `addSubscription(url: string): Promise<Subscription>`
  - `updateSubscription(id: string, input: { name?: string; url?: string }): Promise<Subscription>`
  - `deleteSubscription(id: string): Promise<void>`
  - `refreshSubscription(id: string): Promise<Subscription>`
  - `downloadSubscription(id: string): Promise<{ path: string }>`

- [ ] **Step 1: 给 request 加超时选项**

`frontend/src/lib/http.ts` 的 `RequestOptions` 加 `timeoutMs?: number`，默认仍是 `REQUEST_TIMEOUT_MS`（35 秒）；`setTimeout` 用这个值。

- [ ] **Step 2: 写接口封装**

`api.ts` 里所有动作走 `request`：

- 列表 `request<Subscription[]>(BASE)`
- 添加/更新/刷新/下载 `Content-Type: application/json`
- 删除 `request<void>(..., { method: 'DELETE' })`
- 下载传 `{ timeoutMs: 5 * 60_000 }`，因为要等原生保存对话框

- [ ] **Step 3: 注册工具**

`registry.ts` 加：

```ts
{
  id: 'fengbao-subscriptions',
  name: '暴风资源订阅',
  description: '订阅暴风资源详情页，更新集数并下载去广告的 m3u',
  group: 'IPTV',
  icon: ListVideo,
  component: lazy(() => import('./fengbao-subscriptions')),
}
```

`index.ts` 默认导出页面组件。

- [ ] **Step 4: 写页面**

页面结构：

```text
[ 详情页链接输入 ] [添加]
错误/提示（就地）
列表 / 骨架 / 空状态
底部提示：下载的 m3u 指向本机过滤接口，播放时 Unfurl 需要保持运行。
```

行为：

- `useSWR` key `/api/fengbao/subscriptions`，fetcher 用 `request` + `{ silent: true }`；失败就地显示错误和「重试」。
- 添加：silent；成功后清空输入、`mutate()`；失败把 message 放在输入框下方。
- 每行显示：名称、URL（truncate）、`N 个条目`、`更新于 YYYY-MM-DD HH:mm`。
- 操作：更新（RefreshCw）、下载（Download）、编辑（Pencil）、删除（Trash2）；都是图标按钮，带 `aria-label` 和 Tooltip；请求期间禁用并转圈。
- 更新：`refreshSubscription`，成功后 `mutate()`；失败由 `request` 默认 toast。
- 下载：`downloadSubscription`；`path === ''` 表示取消，不提示；成功后在行下显示「已保存到 <path>」4 秒，用 `window.setTimeout`，卸载时清理。
- 编辑：Dialog 两个 Input（名称、链接）；保存调 `updateSubscription`；链接变了提示会重新解析；错误显示在 Dialog 里；成功后关闭 + `mutate()`。
- 删除：Dialog 确认，文案说明只删本机记录；成功后关闭 + `mutate()`。
- 首次加载 2–3 行 Skeleton；空列表显示引导文案。
- 成功不弹 toast。所有等待有 loading。
- 只用语义色和 spacing/text 类，不写死颜色、字号、px。
- 页面根节点包一层 `TooltipProvider`，否则 Base UI 的 Tooltip 没有上下文。

- [ ] **Step 5: 校验**

Run: `cd frontend && pnpm typecheck && pnpm format && pnpm build`
Expected: 通过；`format` 可能改动文件，改了要一起提交。

- [ ] **Step 6: 提交**

```bash
git add frontend/src/tools/fengbao-subscriptions frontend/src/tools/registry.ts frontend/src/lib/http.ts
git commit -m "feat: 暴风资源订阅工具页"
```

---

### Task 9: 端到端验收

**Files:**
- 无新增文件

- [ ] **Step 1: 全量测试**

Run: `go test ./... && cd frontend && pnpm typecheck && pnpm format && pnpm build`
Expected: 全绿，`pnpm format` 不再产生改动。

- [ ] **Step 2: 起应用**

Run: `wails3 dev`（后台），等窗口出现
Expected: 无启动错误；侧边栏 IPTV 分组下出现「暴风资源订阅」。

- [ ] **Step 3: 添加真实页面**

在页面贴 `https://bfzy5.tv/index.php/vod/detail/id/161114.html`，点添加。
Expected: 出现「背后 第二季」，27 个条目；名称、链接、时间正确。

- [ ] **Step 4: 下载并检查文件**

点下载，存到临时路径；检查：

```bash
head -6 '背后 第二季.m3u'
grep -c '^#EXTINF:-1,' '背后 第二季.m3u'   # 27
grep -c '127.0.0.1:12138/api/fengbao/playlist?url=' '背后 第二季.m3u' # 27
grep -c 'tvg-logo\|group-title' '背后 第二季.m3u' # 0
```

Expected: `#EXTM3U` 开头，`#EXTINF:-1,20260905长播客` 这类行，没有 logo/group。

- [ ] **Step 5: 播放验收**

用 IINA 打开下载的 m3u，选一集，跳到第 5 分钟前后。
Expected: 正常播放，插播广告消失；条目名和页面一致。

- [ ] **Step 6: 更新/改名/删除验收**

- 点更新：集数/更新时间刷新，名称不变。
- 编辑名称：列表和下载文件名跟着变。
- 删除：行消失；重启应用后仍是删除后的状态。

- [ ] **Step 7: 打包**

Run: `wails3 package`
Run: `wails3 build GOOS=windows GOARCH=amd64`
Expected: `bin/unfurl.app` 和 `bin/unfurl.exe` 都构建成功。

- [ ] **Step 8: 提交**

```bash
git add -A
git commit -m "完成暴风资源订阅工具验收"
```

---

## 交付前自查

- 六个路由都在 `apiEndpoints` 里；`go test ./api` 绿。
- m3u 里没有 `group-title`、没有 logo；一条一集；顺序和页面一致。
- 更新失败不删旧集数；存储损坏不覆盖原文件。
- 下载取消不报错；写失败是 `subscription_save_failed`。
- 前端没有成功 toast；所有请求有 loading；`pnpm format` 后无改动。
- `golang.org/x/net` 已是 direct，没有引入新模块。
