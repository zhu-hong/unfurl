# 本机 HTTP 响应协议设计

日期：2026-12-05
状态：已实施（2026-12-05）

## 1. 意图与原因

Unfurl 的前端通过 `http://127.0.0.1:12138` 调本机服务，不走 Wails bindings。现在前后端之间只有一份隐式约定，写在 `frontend/src/tools/bf-adblock/api.ts` 的一个 64 行函数里：非 2xx 时去读 `payload.error.message`，其余情况直接 `response.json()`。

这套约定有三个洞：

- **位置错**。`request<T>` 在工具目录里，第二个工具出现时只能复制粘贴。
- **code 被丢掉**。后端 `abortWithUsecaseError` 的注释写着 "so the frontend can branch on it"，前端却只取 `message` 就 throw，调用方拿不到 `bad_url` / `player_unavailable` 这类稳定标识。
- **协议有缺口**。`/api` 下未注册的路径会掉进 `NoRoute`，交给前端资源处理器，返回 HTML 404；错误的方法返回 404 而不是 405。这两类响应前端解析 JSON 会失败，最终弹出一句笼统的失败提示。

前端即将出现第二个工具，再不定协议，每个工具都会带一套自己的错误处理。

## 2. 目标 / 非目标 / 反目标

目标

- 一份写在 `api` 包里、能被测试守住的响应协议。
- 前端一个 `request<T>` 覆盖所有 JSON 端点，`code` 能带出去供调用方分支。
- 例外端点（如 playlist）有明确规则和登记，不靠口口相传。
- `/api` 下的 404、405 也返回 JSON 错误信封。
- 前端拦截器加超时，不再无限等上游。

非目标

- 不做 API 版本协商、不做鉴权、不做幂等键、不做分页规范。
- 不把前端改成 Wails bindings。
- 不给成功响应加统一信封。
- 不引入 axios 之类的 HTTP 库。

反目标（实现了也算失败）

- 为了"统一"给每个 handler 套三层 `{code,message,data}`，前端每个调用点多一层解包。
- 例外端点只靠"开发者记得"，没有测试护栏，下一个新接口静默逃过协议。
- 前端 catch 之后只拿到一句拼出来的中文文案，想按错误类型做不同处理时只能去正则匹配 message。

## 3. 已确认的决策

| 决策 | 结论 | 谁定的 |
| --- | --- | --- |
| 成功响应形状 | 裸业务对象，不加信封；2xx 即成功，204 表示无内容 | 用户（2026-12-05，三选一里选了裸对象） |
| playlist 等流端点的区分方式 | 不改路由结构，留在 `/api/bf/adblock/playlist`；例外在测试里登记，不引入路径前缀体系 | 用户（原话："不需要特殊路由来区分，前端开发者知道即可"） |
| 错误码是否加域前缀 | 加，`adblock_bad_url` 这种形式 | 我（前端还没消费 code，现在改零成本；多工具后无前缀的 `bad_url` 会撞） |
| 协议版本 | 不加版本头、不做协商；破坏性变更直接换路径（如 `/api/v2/`） | 我（前后端同包发布，版本协商没有消费方） |
| 前端超时 | 35 秒 | 我（analyse 最坏两次上游拉取，每次 15 秒，见 `main.go` 的 `playlistTimeout`） |
| OPTIONS 预检 | `corsMiddleware` 提到 `engine.Use`，在路由分派前应答 | 我（gin 开启 405 后，`OPTIONS /api/bf/adblock/open` 会精确命中已注册路径、被判方法不匹配直接返回 405，`NoRoute` 里的预检分支执行不到，跨源 POST 当场失败。实测确认） |

## 4. 方案对比

**成功响应形状**

- *裸业务对象（选定）*：2xx 直接返回 `{playUrl, stats}`。消费方只有本应用前端，HTTP 状态码已经把成败分开，信封只换来实现层多一层嵌套。
- *`{data}` 单层信封*：所有成功响应套一层 `data`。需要改后端每个 handler 和前端每个调用点，收益是成功响应也"看起来统一"。单消费方下这个收益是幻觉。
- *`{code,message,data}` 三层*：国内常见格式。同一份状态码信息在 HTTP header 和 body 各表达一次，两边不一致时还要决定信谁，冗余最大。

**例外如何识别**

- *改路由结构*：把流端点挪到 `/media/`，拦截器按路径前缀一刀切。规则最干净，但要动现有路径、测试和 `playUrl` 拼接，而且对一个消费方明确的应用来说，收益抵不上改动。用户否掉。
- *按 Content-Type 判定（选定）*：`application/json` 走解析，其它 Content-Type 视为例外。判据在运行时可靠，不需要额外登记就能让拦截器正确行为。
- *响应头标记*：`X-Unfurl-Envelope: none`。多一个要维护的头，且和 Content-Type 表达的是同一件事。

**错误码命名**

- *无前缀*：`bad_url`、`unsupported`。现在只有 adblock 一个域，够用。
- *域前缀（选定）*：`adblock_bad_url`、`adblock_unsupported`。加第二个工具时不会撞，且从 code 就能看出归属。

## 5. 设计

### 5.1 适用范围

协议覆盖 `http://127.0.0.1:12138/api/**` 下的所有响应。

协议不覆盖：`/healthz`（200 空 body，给启动检查用）、`/favicon.ico`、前端页面资源、`NoRoute` 落给前端处理器的非 API 路径。

### 5.2 成功响应

| 情况 | 状态 | Content-Type | body |
| --- | --- | --- | --- |
| 有数据 | 200（或 201） | `application/json` | 业务对象本身 |
| 无数据 | 204 | 无 | 空 |

判定只看状态码。2xx 之外的任何响应都不得被调用方当成业务数据。

### 5.3 错误响应

所有非 2xx 的 JSON 端点统一返回：

```json
{"error":{"code":"adblock_bad_url","message":"url must be http(s)://..."}}
```

- `code` 是稳定标识，调用方按它分支。命名 `<域>_<原因>`，发布后不改。
- `message` 是给人看的一句话，调用方可直接展示。**不保证稳定**，不要拿它做判断。
- `message` 可以带诊断信息（上游状态码、重定向次数），因为这个服务的消费方就是本机用户本人。
- 空 body 的非 2xx 视为协议违规，调用方使用兜底文案。

错误码表：

| code | HTTP | 场景 |
| --- | --- | --- |
| `not_found` | 404 | `/api` 下未注册的路径 |
| `method_not_allowed` | 405 | 路径存在但方法不对 |
| `bad_request` | 400 | body 不是合法 JSON、缺必填字段 |
| `adblock_bad_url` | 400 | url 为空或不满足 http/https |
| `adblock_invalid_playlist` | 422 | 上游内容不是可解析的 m3u8 |
| `adblock_unsupported` | 422 | 直播流、分离音轨等无法改写的形式 |
| `adblock_player_unavailable` | 501 | 当前平台没有 IINA 或未安装 |
| `adblock_upstream_error` | 502 | 上游非 2xx、超时、重定向超限 |
| `subscription_bad_url` | 400 | 订阅链接不是 http(s) |
| `subscription_duplicate` | 409 | 同一详情页已订阅 |
| `subscription_not_found` | 404 | 订阅 ID 不存在 |
| `subscription_upstream_error` | 502 | 详情页抓取失败 |
| `subscription_invalid_page` | 422 | 详情页里没有 bfzym3u8 播放列表 |
| `subscription_save_failed` | 500 | Wails 原生保存写文件失败 |
| `internal_error` | 500 | 未分类的内部错误，不透传原始 err.Error() |

前端还会产生四个 code，它们不来自服务端，但拦截器用同一套 `ApiError` 抛出去：`network_error`（连不上服务）、`timeout`（超过 35 秒）、`protocol_error`（响应不符合本协议）、`unknown_error`（错误信封存在但缺 `code`）。

### 5.4 例外端点

body 的 Content-Type 不是 `application/json` 的端点属于例外，目前有两处：`GET /api/bf/adblock/playlist`（`application/vnd.apple.mpegurl`，IINA 直接取）和 `GET /api/bf/subscriptions/:id/playlist.m3u`（`audio/x-mpegurl`，浏览器按链接下载）。

例外规则：

- 前端不解析、不套错误信封，需要时把原始 `Response` 交出去。playlist 的消费方是 IINA，前端根本不请求它；订阅下载的消费方是浏览器，前端只把 URL 交给用户。
- **非 2xx 时仍然返回 JSON 错误信封**。上游挂了就是 502 + `adblock_upstream_error`，播放器拿到非 2xx 自行处理。错误路径不留口子，否则同一个端点有两个失败格式。
- 例外在测试里显式登记（见 5.7），不写进生产代码的运行时判断。

### 5.5 路由层缺口

`api/router.go` 当前只注册了 `gin.Recovery()`。要补三处，协议才不会在路由层漏。

**预检必须先于方法分派。** gin 开了 `HandleMethodNotAllowed` 之后，`OPTIONS /api/bf/adblock/open` 会精确匹配到已注册的路径、发现方法不匹配，直接进入 `NoMethod` 返回 405，`NoRoute` 里的预检分支根本执行不到。浏览器拿到 405 的预检，`openInIINA` 这个跨源 POST + `application/json` 的请求当场失败。所以把 `corsMiddleware` 提到 `engine.Use`：

- `engine.Use(gin.Recovery(), corsMiddleware())`，删掉 `/api` 组上的 `api.Use(corsMiddleware())`。
- `isAPIPreflight` 和 `NoRoute` 里的预检分支一起删掉，全局中间件已经覆盖。
- 代价是 CORS 头从"仅 `/api`"扩大到所有响应，包括前端页面。本机工具本来就是 `Allow-Origin: *`，没有安全差异。

**405。** `engine.HandleMethodNotAllowed = true`，`engine.NoMethod` 返回 405 + `method_not_allowed`。前提是预检已经在上一步处理完，否则预检会被误判成 405。

**API 404。** `registerWebRoutes` 的 `NoRoute` 里先判断 API 前缀：路径等于 `/api` 或以 `/api/` 开头时返回 404 + `not_found`，不再交给前端处理器。否则前端请求一个打错的 API 路径会收到 HTML，解析 JSON 失败，最后弹出一句和真实原因无关的提示。

`engine.Use` 注册的中间件会被 gin 的 `combineHandlers` 组合进 `NoRoute` 和 `NoMethod` 的 handler 链，所以这两条路径自动带上 CORS 头和 Recovery。实现时先跑一遍 `TestCORSPreflight` 验证这个假设。

### 5.6 前端拦截器

新文件 `frontend/src/lib/http.ts`：

```ts
export class ApiError extends Error {
  readonly code: string
  readonly status?: number
  constructor(code: string, message: string, status?: number)
}

export async function request<T>(path: string, init?: RequestInit): Promise<T>
```

`request<T>` 行为：

| 阶段 | 行为 |
| --- | --- |
| 任何失败分支 | 先弹 `type: 'error'` 的 toast（title 用 message），再抛出 `ApiError` |
| fetch 被拒（连不上） | 抛 `ApiError('network_error', '无法连接本机服务，请确认 Unfurl 正在运行')` |
| 超过 35 秒 | `AbortController` + `setTimeout` 中止，抛 `ApiError('timeout', '请求超时')` |
| 非 2xx + 可解析错误信封 | 抛 `ApiError(code, message, status)`；信封缺字段时用 `unknown_error` 和 `请求失败（HTTP n）` |
| 非 2xx + body 不是 JSON | 抛 `ApiError('protocol_error', '请求失败（HTTP n）', status)` |
| 204 | 返回 `undefined` |
| 2xx + `application/json` | 返回解析值 |
| 2xx + 非 JSON | 抛 `ApiError('protocol_error', ...)`，不静默返回 Response |

失败提示只在这一处弹。调用方不再自己弹 toast，catch 只做页面状态清理（清空旧结果、显示错误文字），错误提示的措辞由 `message` 决定。

超时用 `AbortController` + `setTimeout`，不用 `AbortSignal.timeout`：少依赖一个 WebView 版本特性，行为也好写测试。

`frontend/src/tools/bf-adblock/api.ts` 只保留业务类型和两个函数（`analyse`、`openInIINA`），从 `@/lib/http` 引 `request`。函数签名不变。`bf-adblock.tsx` 的 catch 只清理页面状态，不再弹 toast。

### 5.7 文件与改动点

后端：

- 新增 `api/protocol.go`：`errorBody`、`errorResponse`、code 常量、`abortWithError`、`abortNotFound`、`abortMethodNotAllowed`。这些从 `api/adblock.go` 挪出来，让协议不挂在某一个工具文件里。
- `api/adblock.go`：删掉 `errorBody` / `errorResponse` / `abortWithError` 的定义，错误码换成常量（加 `adblock_` 前缀）。
- `api/router.go`：`engine.Use(gin.Recovery(), corsMiddleware())`，设置 `HandleMethodNotAllowed`，注册 `NoMethod`；删掉 `/api` 组上的 `api.Use(corsMiddleware())`。
- `api/cors.go`：删掉 `isAPIPreflight`。
- `api/static.go`：`NoRoute` 里加 API 前缀的 JSON 404 分支，删掉预检分支。
- `api/protocol_test.go`（新）：护栏测试。
  - 一张显式的端点登记表，每项 `{method, path, probe, want}`。`want` 是 `json` 或 `raw`；`probe` 是能构造出成功请求的函数（query 或 body）。目前三条：`GET /api/bf/adblock/analyze`（json，假源站 url）、`GET /api/bf/adblock/playlist`（raw，同 url）、`POST /api/bf/adblock/open`（json，合法 body）。
  - 表必须与 `engine.Routes()` 的 `/api/**` 路由一一对应：路由多一条没登记的、或登记表里有一条路由已经不存在的，都让测试失败。这是"新端点必须想清楚属于哪类"的强制点。
  - 每条路由用 `probe` 发成功请求：`want=json` 断言 2xx + `application/json` + 能解析；`want=raw` 断言 2xx + 登记的 Content-Type。
  - 每条路由再发一个不带参数的请求，断言非 2xx 时 Content-Type 含 `application/json`、body 能解成 `errorResponse`、code 非空。例外端点也要过这条：playlist 缺 `url` 时是 400 JSON。
  - `/api/does-not-exist` → 404 JSON；`POST /api/bf/adblock/analyze` → 405 JSON；`OPTIONS /api/bf/adblock/open` → 204 且带 `Access-Control-Allow-Origin`。
  - 每个 code 常量至少被一条用例覆盖，防止映射表里出现没人产生的 code。

前端：

- 新增 `frontend/src/lib/http.ts`。
- 改 `frontend/src/tools/bf-adblock/api.ts`。
- `cd frontend && pnpm typecheck` 和 `pnpm format`。

### 5.8 行为变化清单

- `POST /healthz`、`POST /favicon.ico` 等已注册路径的错误方法：404 → 405 JSON。
- `/api/任意未注册路径`：HTML 404 → JSON 404。
- CORS 头范围：仅 `/api` → 所有响应。预检提到 `engine.Use` 的副作用。
- `analyse` 请求超过 35 秒：无限等 → 抛 `timeout`。
- 错误 code 文本：`bad_url` → `adblock_bad_url` 等。现有测试都用 `strings.Contains` 断言子串，`adblock_bad_url` 仍包含 `bad_url`，不会挂；新写的断言要写全。
- `POST /api/bf/adblock/open` 的 body 校验：现在"JSON 解析失败"和"url 为空"都返回 `bad_url`，按 5.3 的表拆成 `bad_request` 和 `adblock_bad_url`。

## 6. 测试与验证

- `go test ./...` 全绿，重点是新的 `api/protocol_test.go`。
- 用 `httptest` 起假源站，覆盖：成功 JSON、422、502、501、404 JSON、405 JSON、playlist 的 Content-Type、OPTIONS 预检。
- 手工：`wails3 dev`，贴一个错误地址，确认 toast 文案来自后端 `message`；杀进程确认 `network_error` 文案；给服务进程发 `SIGSTOP` 让它不响应，等 35 秒确认出 `timeout`，再 `SIGCONT` 恢复。上游黑洞测不出前端超时：后端 `http.Client.Timeout` 是 15 秒，最坏两次共 30 秒就先返回 502 了，35 秒只兜本机进程卡死。

## 7. 约束与已知风险

- 协议靠一张测试登记表守住，不是靠类型系统。登记表与 `engine.Routes()` 一一对应，新加路由不登记会让测试红；但"这个端点该不该返回 JSON"仍要人判断，测试只能检查登记过的结论。
- 现有 `message` 是英文（`url must be http(s)://...`、`unexpected error`），而界面是中文，toast 直接展示会中英混排。本设计不规定语言，只规定"可直接展示"。建议实施时顺手把 adblock 的错误文案改成中文，但会动 `internal/usecase/adblock` 的字符串断言，单独一步做。
- 35 秒超时是按最坏两次 15 秒上游拉取估的。如果以后 analyse 增加第三次拉取，前端超时要跟着调。
- 不加版本头意味着前端必须和后端同包发布。这是 Wails 应用的现状，不是限制。

## 8. 留给构建者

- `ApiError` 用 class 还是工厂函数，`instanceof` 在打包后是否可靠。
- 登记表里 `probe` 的签名怎么设计，三条路由的请求构造差异不小（query / JSON body / 无 body）。
- `protocol.go` 里 code 常量用 `const` 字符串还是带类型的 `ErrorCode`。
- 是否顺手把 `bf-adblock.tsx` 的 catch 改成 `instanceof ApiError` 分支——现在不需要，但能演示协议怎么用。
