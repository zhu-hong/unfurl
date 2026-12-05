# 暴风资源订阅整理设计

日期：2026-12-05
状态：已实施（2026-12-05）

## 1. 意图与原因

现有「暴风资源去广告」只处理单集 m3u8：贴一个地址，过滤广告，交给 IINA。追剧时每集都要手动贴一次，也记不住看到哪了。

新工具解决这一段：贴**暴风资源详情页链接**，把它整理成一份 m3u。一条一集，名字照抄页面（`第01集`、`20260905第1期`……），地址指向本机过滤接口，播放时自动去广告。订阅存在本机，之后可以更新（追新集，名称随页面标题同步）、删除、下载 m3u。

已确认：页面链接由用户提供，工具负责解析；一集一个条目；不要 logo；下载的 m3u 指向本机过滤接口，播放时 Unfurl 要开着。

## 2. 目标 / 非目标 / 反目标

目标

- 添加详情页链接，解析出标题和 `bfzym3u8` 线路的全部集数。
- 一集一个条目，名字用页面显示的，不自己编。
- 本机持久化，重启后还在。
- 更新：重新抓页面，追加/替换集数，保留用户改过的名称。
- 删除：只删本机记录。
- 下载：UTF-8 的 m3u，去掉 logo，每条指向
  `http://127.0.0.1:12138/api/bf/adblock/playlist?url=…`。
- 列表显示名称、链接、集数、最后更新时间。
- 添加/更新/下载有加载态；失败有明确提示。

非目标

- 不做自动定时更新、后台轮询。
- 不解析搜索页/列表页；一个订阅对应一个详情页。
- 不支持 `bfzym3u8` 之外的线路（其他采集源、网盘）。
- 不下载视频，不合并分片。
- 不把所有订阅合并成一个 m3u；一个订阅一份文件。
- 不做条目级编辑（改单集名、排序、删单集）。
- 不做 logo、简介、演员等元数据。
- 不把生成的 m3u 挂到 HTTP 上给电视/手机远程订阅。

反目标（实现了也算失败）

- 少集、重集、集名和页面不一致。
- 导出的条目仍然带广告。
- 更新失败把已有集数清空。
- 订阅只存在内存里，重启就丢。
- 破坏现有的单集去广告工具。

## 3. 已确认的决策

| 决策 | 结论 | 来源 |
| --- | --- | --- |
| 输入 | 暴风资源详情页（`/index.php/vod/detail/id/<id>.html`），不是 m3u | 用户 |
| 条目 | 一集一条，名字照抄页面 | 用户 |
| logo | 不要 | 用户 |
| 下载内容 | 每条指向本机过滤接口，播放时 Unfurl 要开着 | 用户 |
| 存储 | 本机 JSON 文件 | 用户（评审时确认保持 JSON） |
| 更新 | 手动按钮，重新抓页面 | 我方提案 |
| 下载方式 | Wails 弹原生保存框；浏览器直接打开下载链接 | 用户（实施中第二次改定） |
| m3u 分组 | 不写 `group-title`，条目平铺 | 用户（评审时改定） |
| 页面解析 | `div.playlist.wbox.bfzym3u8` 里的 `copy_bfzym3u8[]` | 调研结论 |

## 4. 方案对比

### 4.1 页面数据从哪来

**A. 解析详情页（选定）**。一次请求，页面自带标题和每集的 m3u8。用户给什么链接就抓什么，不依赖隐藏接口。代价是绑定这套 CMS 模板：`playlist wbox bfzym3u8` 区块、`copy_bfzym3u8[]` 复选框。

**B. 调采集 JSON 接口**（`macapi1.com/maccms/json/baofeng/?ac=detail&ids=…`）。数据更干净，但依赖一个和用户链接不同源的第三方接口，改地址、限流、停服就失效。只作为排查参考，不做自动回退。

**C. 让用户手动贴 m3u8**。退回现有工具，满足不了「订阅」。

### 4.2 导出的 m3u 放什么

**A. 指向本机过滤接口（选定，用户已选）**。文件小，每次播放现过滤，源站换集数也不影响。

**B. 导出前把每集过滤后的完整分片拼进一个 m3u**。多个条目的分片会首尾相接，播放器无法按条目播放；拆成多个文件又不符合「一个 m3u」。

**C. 保留源地址不做处理**。不是去广告。

### 4.3 怎么下载

**A. Wails 原生保存 + 浏览器直连链接（选定）**。点下载时先看环境：Wails 里调 `Dialog.SaveFile` 让用户选路径并写文件；普通浏览器里直接打开 `GET /api/bf/subscriptions/:id/playlist.m3u`，浏览器按 `Content-Disposition` 保存。两条路径共用同一份 `Export` 字节。

**B. 只用 HTTP 数据流链接**。实现最简单，浏览器和 Wails 都只是打开链接；但用户明确要求 Wails 里弹系统保存框，已否。

**C. 只用原生保存对话框**。运行环境不是 Wails 时没有这个 API，浏览器里也落不了盘；已否。

### 4.4 什么时候更新

**A. 手动（选定）**。列表里每项一个「更新」按钮。用户知道什么时候在追新集。

**B. 启动时自动刷新**。启动变慢、发网络请求、失败还要处理，不值。

**C. 下载前自动刷新**。下载要等网络，离线时连已缓存的集数都导不出。

### 4.5 存储：JSON 文件、SQLite 与内存

**A. JSON 文件（选定）**。一个 `subscriptions.json`，原子写，`Store` 接口把它和用例隔开。加字段只改 struct，旧文件缺字段读零值，多出来的字段旧版本忽略，不需要迁移。

**B. SQLite**。事务、索引、部分更新更强，但现在的读写只有 list/get/put/delete，单进程，几十个订阅、几千条集数，没有查询和并发需求。Windows 构建是 CGO=0，`mattn/go-sqlite3` 不能用；纯 Go 的 `modernc.org/sqlite` 会把转译后的 SQLite 编进二进制，`ncruces/go-sqlite3` 要带 WASM 运行时，体积和构建时间都增加。episodes 是嵌套数组，进 SQLite 要么拆子表 + 外键 + 事务，要么塞 JSON 列，后者等于 JSON 外面套个库。等出现按集频繁写（播放进度）、搜索筛选、几万条以上或多进程访问再换，只改 `internal/repo/subscriptions`，API 和前端不动。

**C. 内存**。重启丢订阅，不满足持久化目标。

## 5. 设计

### 5.1 分层与文件

```
internal/domain/bfzy/                        详情页解析，纯函数
internal/domain/bfzy/testdata/               真实页面裁剪后的夹具
internal/usecase/subscription/               订阅用例：增删改查、更新、导出、下载
internal/repo/subscriptions/                 JSON 文件存储
internal/repo/remotehttp/                    通用远程文本抓取（由 remoteplaylist 改名）
internal/platform/filesaver/                 原生保存对话框 + 写文件
api/subscriptions.go                         HTTP 路由、DTO、错误映射、m3u 下载端点
frontend/src/tools/bf-subscriptions/    页面、接口封装、子组件
```

依赖方向照仓库约定：domain 不 import 外层；usecase 只依赖 domain 和自己声明的接口；repo/platform 实现接口；api 只做协议转换；组装只在 `main.go`。

`remoteplaylist` 改名 `remotehttp`：这个抓取器（浏览器 UA、Referer、15 秒超时、最多 5 次重定向、4MB 上限）现在既要抓 m3u8 也要抓 HTML 页面，名字改成中性的。行为不变，`bf-adblock` 用例的接口签名本来就一致，不用动。

### 5.2 页面解析（domain/bfzy）

```go
type Episode struct {
    Name string
    URL  string
}

type Page struct {
    Title    string
    Episodes []Episode
}

func Parse(body []byte, pageURL *url.URL) (Page, error)
```

规则：

- 用 `golang.org/x/net/html` 解析。go.mod 里已有这个模块（Wails 的间接依赖），提升为直接依赖，不新增下载。不用正则拼 HTML：属性顺序、实体转义、嵌套标签都会踩坑。
- 找 `class` 同时含 `playlist`、`wbox`、`bfzym3u8` 的**第一个** `div`；取其中 `name="copy_bfzym3u8[]"` 的 `input`，按文档顺序读 `value`。
- `value` 形如 `名称$https://…/index.m3u8`，按第一个 `$` 切。名称去空白，空名称回退 `第N集`；URL 去空白。
- 相对 URL 按页面最终地址解析成绝对地址；只保留 http/https，其余条目跳过。
- 没有 `bfzym3u8` 区块，或一条都没有 → `ErrNoPlaylist`。
- 标题：取 `<title>` 文本，优先截到「详情介绍」之前；没有再截到「在线观看」或最后一个「 - 」之前；都失败就返回空字符串，由用例兜底成「暴风资源订阅」。标题只用于默认名称，用户能改。
- 按 UTF-8 处理，去 BOM。

页面里的简介、封面、演员不解析。

真实页面已验证：`https://bfzy5.tv/index.php/vod/detail/id/161114.html` 的标题是「背后 第二季」，`bfzym3u8` 区块有 27 个复选框，值形如 `20260905第1期$https://v.fengbao14.com/…/index.m3u8`。

### 5.3 数据模型与存储（repo/subscriptions）

```go
type Subscription struct {
    ID        string
    Name      string
    URL       string
    Episodes  []bfzy.Episode
    CreatedAt time.Time
    UpdatedAt time.Time // 最后一次成功解析页面
}
```

文件位置：

- macOS：`~/Library/Application Support/Unfurl/subscriptions.json`
- Windows：`%AppData%\Unfurl\subscriptions.json`

即 `os.UserConfigDir()` + `Unfurl` + `subscriptions.json`。首次写入时建目录。

```json
{
  "version": 1,
  "subscriptions": [
    {
      "id": "sub_3f2a9c1b",
      "name": "背后 第二季",
      "url": "https://bfzy5.tv/index.php/vod/detail/id/161114.html",
      "episodes": [
        {
          "name": "20260905第1期",
          "url": "https://v.fengbao14.com/video/beihoudierji/a683b0470538/index.m3u8"
        }
      ],
      "createdAt": "2026-12-05T12:00:00+08:00",
      "updatedAt": "2026-12-05T12:00:00+08:00"
    }
  ]
}
```

- 内存里加互斥锁；写文件先写同目录临时文件再 `os.Rename`，写失败不改变内存状态。
- 读取失败（JSON 坏了、目录建不了）时存储进入错误状态，所有方法返回这个错误。不覆盖原文件，不让用户数据悄悄消失；UI 显示读取失败，用户修好文件后重启。
- 文件不存在视为空列表。
- 列表按 `CreatedAt` 倒序，新加的在上。
- ID 用 `crypto/rand` 8 字节十六进制，加 `sub_` 前缀。

### 5.4 用例（usecase/subscription）

```go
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

func New(source PageSource, store Store, saver FileSaver, baseURL string) *Service
```

- `List()`：透传存储。
- `Add(ctx, pageURL)`：校验 http(s) → 抓页面 → `bfzy.Parse` → 查重（同一 URL 已存在返回 `ErrDuplicate`）→ 名称默认页面标题 → 生成 ID/时间 → `Put`。
- `Update(ctx, id, name, pageURL)`：取旧记录；链接变了就重新抓、解析、查重；只改名就不抓；`updatedAt` 只在重新解析成功时更新；失败不改任何字段。
- `Refresh(ctx, id)`：用存着的链接重新抓、解析，替换 episodes 和名称（页面标题非空时），更新 `updatedAt`；失败保留旧记录并返回错误。
- `Delete(id)`：不存在返回 `ErrNotFound`。
- `Export(id)`：用缓存的 episodes 生成 m3u，不发网络请求；文件名 `<名称>.m3u`，清洗非法字符。HTTP 下载端点和 Wails 保存都基于它。
- `Download(id)`：只在 Wails 里调用，`Export` 后交给 `FileSaver`；取消不算错误，写失败包成 `ErrSaveFailed`。

m3u 生成：

```
#EXTM3U
#EXTINF:-1,20260905第1期
http://127.0.0.1:12138/api/bf/adblock/playlist?url=https%3A%2F%2Fv.fengbao14.com%2F…
```

- 一条一集，顺序和页面一致。
- 不写 logo、`group-title`、`tvg-id`、`tvg-name`、`catchup`、`x-tvg-url`。条目平铺，播放器里直接看到集名。
- 剧名只用于列表显示和下载文件名，不写进 m3u。
- 地址用 `url.QueryEscape`，和现有 `PlayURL` 一致。
- UTF-8、`\n` 换行、结尾带换行。

错误：

```go
ErrBadURL       // 不是 http(s) 地址
ErrUpstream     // 页面打不开、非 200、超时
ErrInvalidPage  // 页面里没有 bfzym3u8 播放列表
ErrDuplicate    // 同一页面已订阅
ErrNotFound     // 订阅不存在
ErrSaveFailed   // 原生保存写文件失败
```

HTTP 下载的错误仍是 404/500 的 JSON 信封；Wails 保存失败由 `FileSaver` 返回，包成 `ErrSaveFailed`，api 映射成 `subscription_save_failed`。

### 5.5 HTTP 接口

```
GET    /api/bf/subscriptions                 列表
POST   /api/bf/subscriptions                 添加 {"url":"..."}
PATCH  /api/bf/subscriptions/:id             改名/换链接 {"name":"...","url":"..."}
DELETE /api/bf/subscriptions/:id             删除
POST   /api/bf/subscriptions/:id/refresh     重新解析（集数和名称同步）
POST   /api/bf/subscriptions/:id/save        Wails 原生保存 {"path":"..."}
GET    /api/bf/subscriptions/:id/playlist.m3u 浏览器下载 m3u（非 JSON 成功响应）
```

PATCH 保留给接口调用，页面不再暴露编辑入口；名称由刷新同步。

DTO：

```json
{
  "id": "sub_3f2a9c1b",
  "name": "背后 第二季",
  "url": "https://bfzy5.tv/…/161114.html",
  "episodeCount": 27,
  "createdAt": "2026-12-05T12:00:00Z",
  "updatedAt": "2026-12-05T12:00:00Z"
}
```

不返回 episodes 全文；列表够用，导出在后端做。

- 添加成功 201；PATCH/refresh 200；DELETE 204。
- 保存成功 200，返回 `{"path":"/Users/…/背后 第二季.m3u"}`；用户取消返回 `{"path":""}`，仍是 200；写失败 500 `subscription_save_failed`。
- 浏览器下载成功 200，`Content-Type: audio/x-mpegurl`，`Content-Disposition: attachment; filename="subscription.m3u"; filename*=UTF-8''<编码后的剧名.m3u>`。文件内容就是 `Export` 的字节；带 `?inline=1` 时省略 `Content-Disposition`，给播放器直接取。错误路径仍是 JSON 信封，ID 不存在 404 `subscription_not_found`。这是继 `/api/bf/adblock/playlist` 之后第二个「成功非 JSON、失败仍 JSON」的端点，响应协议文档的例外列表要同步。
- 错误码：

| code | 状态 | 场景 |
| --- | --- | --- |
| `subscription_bad_url` | 400 | 不是 http(s) 地址 |
| `subscription_duplicate` | 409 | 同一页面已订阅 |
| `subscription_not_found` | 404 | 订阅不存在 |
| `subscription_upstream_error` | 502 | 页面抓取失败 |
| `subscription_invalid_page` | 422 | 页面里没有暴风资源的播放列表 |
| `subscription_save_failed` | 500 | 原生保存写文件失败 |
| `internal_error` | 500 | 存储等其他失败 |

- 新路由全部登记到 `api/protocol_test.go` 的 `apiEndpoints`，跑 `go test ./api`。协议测试需要预置一条订阅和假的页面源，保证每个 probe 能成功。现有探针默认成功状态是 200、失败请求是「同一路径不带 body」；这次要补三处：创建返回 201，探针要接受；列表端点没有可构造的失败请求，标记跳过；带 `:id` 的端点在失败用例里换成不存在的 ID。Wails 保存用 JSON 探针，浏览器下载用 `want=raw` 断言 `audio/x-mpegurl`；两者的失败用例都指向不存在的 ID，并仍按 JSON 信封解析。路由覆盖表里的 `:id` 和具体 ID 用模板字段对齐。

### 5.6 两条下载路径

**Wails 里**：行内「下载」→ `POST /api/bf/subscriptions/:id/save` → 服务端 `filesaver` 调 `Dialog.SaveFile` → 写文件 → 返回路径。取消返回空 path，不算错误。请求超时放宽到 5 分钟，避免用户选路径时前端先报超时。

**普通浏览器里**：同一个按钮直接 `window.open` `GET /api/bf/subscriptions/:id/playlist.m3u`，浏览器按 `Content-Disposition` 保存，页面不做 Blob。

环境判断：用 `index.html` 注入的 `hasWails`；Wails 运行时 API（如 Clipboard）在 `hasWails` 里动态 import，浏览器走 `navigator.clipboard`。两条路径共用 `Export` 的字节；raw 端点给浏览器（`?inline=1` 给播放器），save 端点只给 Wails。下载链接固定，更新订阅后同一个地址返回新集数，也能直接填进播放器当订阅源。

### 5.7 前端

注册表加一条：id `bf-subscriptions`，名称「暴风资源订阅」，分组「IPTV」，图标 `ListVideo`，`lazy(() => import('./bf-subscriptions'))`。路由和侧边栏不动。

```
[ 暴风资源详情页链接                    ] [添加]

┌──────────────────────────────────────────────┐
│ 背后 第二季（标题可点，进详情页）  27 个条目    │
│                    [下载] [复制] [播放] [删除] │
│ 上次抓取 3 分钟前 [↻]                         │
└──────────────────────────────────────────────┘

Wails 里下载会弹系统保存对话框；浏览器里直接打开下载链接。播放时 Unfurl 需要保持运行。
```

- 数据走 SWR：key `/api/bf/subscriptions`，fetcher 用 `silent: true`，失败在页面里显示错误和「重试」。
- 添加：`request` silent，失败在输入框下方就地显示；成功后清空输入、`mutate`。
- 更新：按钮放在“上次抓取 …”那一行，POST refresh，行内按钮转圈；成功后集数、名称和上次抓取时间一起刷新，失败用默认 toast（没有就地位置）。
- 下载：Wails 里 POST save，按钮转圈等原生对话框；浏览器里直接 `window.open` 下载链接。成功不弹 toast，取消不提示。
- 复制：复制 `playlistUrl(id)`；Wails 里动态 import Clipboard，浏览器用 `navigator.clipboard`；成功时图标变 Check 1.5 秒，失败只弹 error toast。
- 标题是详情页链接：浏览器里 `<a target="_blank">` 开新标签页；Wails 里 `preventDefault` 后动态 import `Browser.OpenURL` 交给系统浏览器，失败弹 error toast。
- 播放：仅 macOS 显示。POST `/api/bf/adblock/open`，把 `playlistUrl(id, true)`（不带 attachment）交给 IINA；按钮转圈，失败弹 error toast。Windows 和普通浏览器里不出现这个按钮。IINA 启动后 player 每秒看一次它的窗口，全部消失时把 Unfurl `Show()` + `Focus()` 回原来的层级；最多等 30 秒让 IINA 先出现窗口。
- 删除：Dialog 确认，说明只删本机记录；成功后 `mutate()`。
- 删除：Dialog 确认，说明只删本机记录；成功后 `mutate`。
- 加载：首次显示 2–3 行 Skeleton；空列表显示引导文案。
- 不弹成功 toast。请求期间按钮禁用、转圈。
- 时间显示 timeago（`刚刚` / `3 分钟前` / `昨天` / `上个月`），用 `Intl.RelativeTimeFormat('zh-CN', {numeric:'auto'})`；悬停 title 给 `YYYY-MM-DD HH:mm` 绝对时间；页面每 30 秒刷新一次相对时间。
- 不新增 shadcn 组件；用已有的 Card/Button/Input/Dialog/Skeleton/Tooltip/Separator。缺了再按项目规则装。

### 5.8 组装

`main.go`：

- 同一个 `remotehttp.Fetcher` 给 adblock 和 subscription 用。
- 存储路径 `os.UserConfigDir()` + `Unfurl/subscriptions.json`；取不到配置目录时退回 `os.TempDir()` 并打日志。
- `filesaver.New()`。
- `subscription.New(source, store, filesaver.New(), httpBaseURL)`。
- `api.Deps` 加 `Subscriptions`。

`remoteplaylist` → `remotehttp` 的改名同步改 `main.go`、`api/adblock_test.go` 的 import 和注释；行为不变。

## 6. 测试与验证

domain：

- 真实页面夹具：标题「背后 第二季」，27 条，名字和 URL 对得上，顺序一致。
- HTML 实体（`&amp;`）、相对 URL、空名称回退 `第N集`。
- 没有 `bfzym3u8`、有区块但没有 input、`value` 不是 `名称$URL` 结构。
- 标题截取的三种情况：「详情介绍」「在线观看」「 - 」。

usecase：

- 添加：解析、默认名称、去重、坏链接、上游错误、页面没有播放列表。
- 刷新：集数增加、名称同步页面标题；标题为空保留旧名；失败保留旧记录。
- 播放：把 `playlistUrl(id, true)` 交给 IINA；失败返回错误，不影响订阅数据。inline 地址不返回 attachment。
- 导出：`#EXTM3U`、无 logo、无 `group-title`、URL 编码、结尾换行。
- 保存：成功、取消、写失败。
- 浏览器下载端点：200、`audio/x-mpegurl`、`Content-Disposition` 带 UTF-8 文件名、body 和 `Export` 一致；不存在 404 JSON。

repo：

- 写入后重新构造能读到；列表倒序；删除。
- 坏 JSON → 方法返回错误且不覆盖文件。
- 文件不存在 → 空列表。
- 用临时目录，不碰真实配置目录。

api：

- 每个端点的成功和主要错误码（bad url / duplicate / not found / invalid page / save failed）。
- 协议登记表和实际路由一致；保存端点用 JSON 探针，浏览器下载用 raw 探针，失败仍按 JSON 信封。
- `go test ./api`。

前端：

- `pnpm typecheck`、`pnpm format`、`pnpm build`。
- 手工：添加 `https://bfzy5.tv/index.php/vod/detail/id/161114.html`，看到 27 个条目；下载，检查文件里没有 logo、每条指向 `127.0.0.1:12138`；用 IINA 打开其中一集，确认广告被去掉；点更新，集数/名称/时间一起变化；点播放，IINA 打开 m3u；关闭 IINA 后 Unfurl 回到原来的层级；删除后列表为空。

## 7. 约束与已知风险

- 解析绑定这套页面模板：`playlist wbox bfzym3u8` 或 `copy_bfzym3u8[]` 改结构就失效。错误会明确提示，旧数据保留。
- 只取 `bfzym3u8` 一条线路；页面只有其他线路时添加失败。
- 页面反爬：目前浏览器 UA + Referer 直接 200；以后要 cookie/验证码不处理。
- 名称从 `<title>` 截取，刷新时会跟着页面标题变；页面标题为空时保留旧名。标题只用于默认名称和下载文件名。
- 页面不是 UTF-8 时标题/集名会乱码；当前只按 UTF-8。
- 下载的 m3u 只在本机有效，播放时必须开着 Unfurl；关掉应用就播不了。
- 分片直连源站；源站要求 Referer 以外的鉴权时仍会失败（沿用现有工具的限制）。
- 更新是手动的；不点更新就下载，拿到的是上次的集数。
- 浏览器下载链接由本机服务提供，必须开着 Unfurl；Wails 保存对话框打开期间请求一直挂着，超过 5 分钟会超时，对话框本身不会自动关。
- 前端用 `index.html` 注入的 `hasWails` 判断环境；Wails 运行时 API 必须在 `hasWails` 里动态 import，并给浏览器兜底。
- 存储文件损坏时工具不可用，需要手动修；这是为了不覆盖用户数据。
- 现有去广告规则不变；误删/漏删的风险沿用现有设计。

## 8. 留给构建者

- Go 侧 HTML 遍历的具体函数拆分。
- 页面解析失败时的具体文案。
- 保存对话框默认目录（现在不设置，沿用系统上次位置）。
- 前端行内操作按钮的图标和 tooltip 文案。
