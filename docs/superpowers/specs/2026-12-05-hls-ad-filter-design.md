# HLS 去广告工具设计

日期：2026-12-05
状态：待评审（第二稿：改为只改写地址，不做分片转发）

## 1. 意图与原因

用 IINA 播放暴风资源的点播流时，第 5 分钟附近会插一段约 26 秒的广告，没法跳过。排查结果：广告不是播放器层面注入的，而是直接写在 m3u8 里——第 100 个分片之后插入 9 个分片（约 25.76 秒），地址走 `/video/adjump/time/`，被前后两个 `#EXT-X-DISCONTINUITY` 夹住。播放器无法识别或跳过它，只能在播放前改写播放列表。

用户已确认：这个功能加进 Unfurl，用 gin 起路由做过滤，带 UI。分片不做转发，直接让播放器访问源站。

目标用户是写这份文档的人自己：一个地址贴进去，点一下，IINA 开始播没有广告的版本。

## 2. 目标 / 非目标 / 反目标

目标

- 输入一个 m3u8 地址，得到本机可播放的地址，播放时不含插播广告。
- 界面明确显示过滤结果：源分片数、保留数、删掉的段数和时长。
- 解析失败、源站报错、网络超时都有 toast 提示；解析过程中有 loading 状态。
- 一键用 IINA 打开，或复制地址手动粘贴。

非目标

- 不做批量、不做历史记录、不做订阅、不做下载到本地。用户已明确这版只做单集解析。
- 不做分片转发，不代取视频数据，播放器直连源站。
- 不做通用流媒体代理，不支持 DASH、不支持 DRM、不支持直播流（`#EXT-X-ENDLIST` 为空的播放列表直接报错）。

反目标（实现了也算失败）

- 规则误删正片分片，导致播放时长不完整或跳段。
- 为了去广告把源站视频下载到本地再播放（慢、占磁盘，用户不需要）。
- 把过滤做成只能删固定关键词，换个站点就失效。

## 3. 已确认的决策

| 决策 | 结论 | 谁定的 |
| --- | --- | --- |
| 分片传输 | 只改写地址：播放列表里分片指向源站绝对地址，播放器直连 | 用户（第二稿改定，理由是源站本来就是公开分享的） |
| 接口鉴权 | 不做，CORS 全放开 | 用户 |
| UI 范围 | 只做单集解析，不做历史记录 | 用户 |
| 状态反馈 | 错误用 toast，解析中用 loading | 用户 |
| 技术栈 | 沿用现有 gin + Wails + React，不引入新框架 | 用户 |

## 4. 方案对比

**A. 只改写地址（选定）**。`/hls/:id/index.m3u8` 吐出改写后的播放列表，分片地址是源站绝对地址，IINA 直连源站取流。Unfurl 只处理几百行文本，视频流量不经过本机进程。已验证：把改写后的列表用本机 HTTP 服务吐出来，ffmpeg 跳到第 10 分钟能正常读，说明播放器接受这种结构（关键点是列表本身走 http，播放器就不会撞上 ffmpeg 的协议白名单）。

**B. 全量转发**。分片也经 Unfurl 代取，能自带 UA/Referer，兼容防盗链源。被否：用户明确不要，且这个站的分片是公开静态文件，代取只会多一层开销和一个故障点。

**C. 导出本地文件 + 打开 IINA**。被否：mpv 打开本地 m3u8 去拉远程分片会撞 ffmpeg 协议白名单（`Protocol 'https' not on whitelist 'file,crypto,data'`），必须改 IINA 的 mpv 参数，把配置成本转嫁给用户；走本机 HTTP 没这个问题。

选 A 的代价写清楚：源站一旦要求 Referer 才能取分片，这条路就播不了（那时才需要 B）。

## 5. 设计

### 5.1 分层与文件

按仓库既有的整洁架构约定，依赖只向内。

```
internal/domain/hls/           播放列表解析、广告判定、地址改写（纯逻辑，无 IO）
internal/usecase/hlsfilter/    会话创建与播放列表取用的用例编排，声明两个接口
internal/repo/remoteplaylist/  拉取播放列表的 HTTP 实现
internal/repo/memsession/      内存会话存储
internal/platform/player/      open -a IINA 的平台实现（darwin / 其他平台 stub）
api/hls.go                     DTO、路由、错误码映射、CORS
main.go                        组装：构造依赖、注入端口和本机基地址
```

`internal/service` 这次不动：本版不使用 Wails service binding，前端全部走本机 HTTP。调用面只有三个接口，httptest 就能端到端测；以后要接菜单或快捷键再加 service 包一层。

### 5.2 接口

```
POST /api/hls/sessions
  req  {"url": "https://.../index.m3u8"}
  resp 201 {"id","playUrl","stats":{"segments","kept","dropped","sourceDuration","keptDuration","warnings":[]}}

GET  /hls/:id/index.m3u8          改写后的播放列表，Content-Type: application/vnd.apple.mpegurl
POST /api/hls/open                req {"url":"http://127.0.0.1:12138/hls/..."}，调用系统打开 IINA
```

错误统一 `{"error":{"code":"bad_url|upstream_error|invalid_playlist|not_found|unsupported|player_unavailable","message":"..."}}`，状态码 400 / 502 / 422 / 404 / 422 / 501。

`playUrl` 由后端拼绝对地址，基地址从组装处注入，测试里换成本地 httptest 的地址。

### 5.3 播放列表解析与过滤（domain）

按行解析，不引第三方 m3u8 库：格式足够简单，自己写才能精确控制保留哪些标签。

- 识别主播放列表（含 `#EXT-X-STREAM-INF`）：选 `BANDWIDTH` 最大的一路作为媒体播放列表，重新拉一次再过滤。媒体播放列表没有 `#EXT-X-ENDLIST` 视为直播流，返回 `unsupported`。
- 收集分片：`#EXTINF:<duration>,` 后的一行是 URI，其余标签原样保留（含 `#EXT-X-KEY`、`#EXT-X-MAP`，它们指向源站，与分片直连的取向一致）。
- 广告判定，命中任一即删：
  1. 分片解析后的目录与播放列表所在目录不同（覆盖 `/video/adjump/...` 这类外挂广告目录，不依赖关键词）。
  2. URI 包含关键词（默认 `adjump`，大小写不敏感）。
- 保护：如果判定要删掉超过一半分片，认为规则不适用，一段都不删，返回 warning `rule_mismatch`，UI 显示"0 段移除"。
- 清理 `#EXT-X-DISCONTINUITY`：在原列表里紧邻的分片有被删的，这个标记一并删掉（两个保留分片之间的标记保留），避免删广告后留下无意义的时间戳跳变。
- 改写：保留的分片 URI 换成解析后的源站绝对地址。相对地址按播放列表最终地址（跟随重定向后的）解析。

### 5.4 拉取与会话

- 拉播放列表：浏览器 UA、`Referer: <源站 origin>/`、不带 cookie、超时 15 秒、跟随重定向最多 5 次、响应上限 4 MB。实测这个站两种请求头都不校验，带上是为别的站留余地。
- 只允许 http/https 输入；其它 scheme 直接 400。
- 进程内 `map[string]*Session`，id 为 12 字节随机数的 base32。会话保存源地址、改写后的播放列表、创建时间；TTL 6 小时，写入时顺带清理过期项，不起后台 goroutine。
- 会话在内存里，应用重启后已交给 IINA 的地址失效，播放中重启 Unfurl 会中断播放。

### 5.5 监听与 CORS

监听保持 `:12138` 不变。原本考虑收到 `127.0.0.1` 以配合"不鉴权"，用户明确不改：现有行为里局域网访问前端页面是保留能力。

`/api` 路由加 CORS 中间件：`Access-Control-Allow-Origin: *`、允许 `Content-Type`、处理 `OPTIONS` 预检。Wails 窗口的源和 `http://127.0.0.1:12138` 不同源，开发模式下 Vite 还跑在 :9245，必须有它。`/hls` 路由不需要 CORS，播放器不是浏览器。

`/api/hls/open` 只校验 scheme 是 http/https，然后交给平台层打开，不做更多限制——这是用户选定的信任模型。

### 5.6 前端

- 工具注册表加一条：id `hls-clean`，名称「视频去广告」，分组「媒体」，图标用 `Scissors`。`Tool` 类型加可选 `component` 字段，`routes/tools/$toolId.tsx` 有这个字段就渲染，没有就保留现有"待实现"占位。侧边栏、命令面板、路由都不用改。
- 页面结构：

```
视频去广告
[ https://..../index.m3u8            ] [解析]
────────────────────────────────────
共 485 段 · 24:12          移除 1 段 · 25.8s
http://127.0.0.1:12138/hls/k7q2.../index.m3u8  [复制]
[ 用 IINA 播放 ]   [ 重新解析 ]
```

- 状态：解析中按钮禁用并显示转圈，输入框保留内容；失败弹 toast（sonner），同时把错误信息留在结果区，方便复制排查。
- 新增 shadcn 组件：`sonner`（toast）、`card`、`badge`、`field`/`label`；`<Toaster />` 挂在 AppShell。
- API 基地址常量放 `src/config/app.ts`（`http://127.0.0.1:12138`）。非 macOS 平台隐藏「用 IINA 播放」按钮，只留复制。

### 5.7 组装

`main.go` 构造：repo（HTTP 客户端、内存存储、平台播放器）→ usecase → `api.NewRouter(web, deps)`，deps 带基地址。`api.NewRouter` 的签名变化会连带改 `main_test.go` 和 `api/router_test.go`。

## 6. 测试与验证

- domain：表驱动覆盖正常过滤、关键词命中、目录规则、主播放列表选路、超过一半被判广告时回退、孤立 DISCONTINUITY 清理、直播流拒绝、相对地址按最终地址解析。
- usecase：用 fake 下载器/存储/播放器覆盖成功、上游 404、超时、非法地址、会话不存在。
- api：用 `httptest` 起一个假源站（播放列表 + 两个分片），验证 201 响应字段、返回的播放列表里分片是源站绝对地址、CORS 预检、404/422 分支。
- 回归夹具：把示例地址抓到的真实播放列表存进 `internal/domain/hls/testdata/`，断言 485 段里删掉 9 段、移除时长 25.76 秒、保留 476 段。
- 手工验收：`wails3 dev` 打开页面，贴入 `https://v.fengbao14.com/video/JOJOdeqimiaomaoxianbiaomayelang/d097a2328f0a/index.m3u8`，点「用 IINA 播放」，跳到 5:00 前后确认没有广告，总时长从 24:12 变成 23:47。

## 7. 约束与已知风险

- 规则依赖"广告分片不在播放列表目录下"这一现状。源站换 CDN 结构或把广告放进同一目录时失效；保护规则会拦住误删，但广告会漏过去，此时 UI 显示 0 段移除。
- 源站如果要求 Referer 才能取分片，直连方案播不了，只能改回转发。
- IINA 只在 macOS 存在；Windows 上按钮隐藏，只能复制地址给别的播放器。
- 端口仍是固定 12138，被占用时应用启动失败（沿用现有行为）。

## 8. 留给构建者

- 具体的 Go 包内文件切分和函数签名。
- sonner 与现有 shadcn/Base UI 组件的接入细节，以及 toast 的文案措辞。
- 会话是否在播放器关闭后提前回收（本设计只在 TTL 到期时回收）。
