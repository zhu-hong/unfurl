# 本机 HTTP 响应协议 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把前后端之间的隐式约定固化成一份可测试的响应协议：错误信封单一来源、路由层 404/405 不再漏、例外端点有登记、前端只有一个拦截器。

**Architecture:** 后端把 `errorBody` / `errorResponse` / `abortWithError` / code 常量集中到 `api/protocol.go`；`api/router.go` 把 CORS 提到全局中间件并开启 405；`NoRoute` 对 `/api` 前缀返回 JSON 404。前端新增 `frontend/src/lib/http.ts`，`request<T>` 统一超时、错误信封解析和 `ApiError`。协议由 `api/protocol_test.go` 的端点登记表守住。

**Tech Stack:** Go 1.26 / gin v1.12.0 / React 19 / TypeScript / Vite / pnpm。

**Spec:** `docs/superpowers/specs/2026-12-05-api-response-protocol-design.md`

## Global Constraints

- 成功响应不加信封：2xx + 业务对象本身，204 表示无内容。
- 错误响应统一 `{"error":{"code":"...","message":"..."}}`；code 形如 `<域>_<原因>`，发布后不改；message 只保证可展示。
- 例外端点（Content-Type 非 JSON）成功时不套信封，**出错时仍返回 JSON 错误信封**。
- 前端不直接 `fetch`，一律走 `frontend/src/lib/http.ts` 的 `request<T>`。
- 不引入新依赖（前端不加 axios/vitest，后端不加库）。
- 后端验证：`go test ./...`；前端验证：`cd frontend && pnpm typecheck && pnpm format`。
- 前端超时 35 秒，用 `AbortController` + `setTimeout`，不用 `AbortSignal.timeout`。

## Review Focus

- **新增 `/api` 路由漏登记端点表**：护栏测试必须红。预期行为是漏登记就失败，不是静默通过。Task 3 的集合比对覆盖。
- **前端绕过 `request<T>` 直接 fetch**：错误会退回"只有一句 message、无超时、code 丢失"。审查时 `grep -rn "fetch(" frontend/src` 应只有 `lib/http.ts` 一处。
- **流端点出错返回 HTML 或空 body**：`/api/fengbao/playlist` 缺 `url` 时必须 400 JSON 错误信封。Task 1 的精确 code 断言和 Task 3 的失败探针覆盖。
- **OPTIONS 预检被 405 拦掉**：`openInIINA` 的跨源 JSON POST 会失败。Task 2 的 `OPTIONS /api/fengbao/open → 204` 覆盖。
- **有人把成功的 JSON 响应改成非 JSON，登记表仍标 `want=json`**：测试会红。Task 3 的成功探针覆盖。

---

### Task 1: 错误信封的单一来源

**Files:**
- Create: `api/protocol.go`
- Modify: `api/fengbao.go`（删掉 36-43 行的 `errorBody` / `errorResponse` 定义；92-96 行 `openInPlayer` 拆校验分支；116-135 行改用常量）
- Modify: `api/fengbao_test.go`（现有断言改成精确 code）
- Test: `api/protocol_test.go`（新建）

**Interfaces:**
- Consumes: 无。
- Produces:
  - `abortWithError(c *gin.Context, status int, code, message string)`
  - `isAPIPath(path string) bool`
  - code 常量：`CodeNotFound`、`CodeMethodNotAllowed`、`CodeBadRequest`、`CodeFengbaoBadURL`、`CodeFengbaoInvalidPlaylist`、`CodeFengbaoUnsupported`、`CodeFengbaoPlayerUnavailable`、`CodeFengbaoUpstreamError`、`CodeInternal`
  - `decodeError(t *testing.T, rec *httptest.ResponseRecorder) errorBody`（供 Task 2、3 复用）

- [ ] **Step 1: 写失败测试**

新建 `api/protocol_test.go`：

```go
package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// decodeError requires a protocol-shaped error body and returns it.
func decodeError(t *testing.T, rec *httptest.ResponseRecorder) errorBody {
	t.Helper()
	var body errorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body is not an error envelope: %v (%s)", err, rec.Body.String())
	}
	return body.Error
}

func TestAnalyseMissingURLErrorCode(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/analyze", nil))

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

func TestPlaylistMissingURLErrorCode(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/fengbao/playlist", nil))

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

func TestOpenRejectsNonJSONBody(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader("not json"))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeBadRequest {
		t.Fatalf("code = %q, want %q", got, CodeBadRequest)
	}
}

func TestOpenRejectsEmptyURL(t *testing.T) {
	engine := newTestEngine(newPlaylistServer("", http.StatusOK), &stubLauncher{})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/fengbao/open", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
	}
	if got := decodeError(t, rec).Code; got != CodeFengbaoBadURL {
		t.Fatalf("code = %q, want %q", got, CodeFengbaoBadURL)
	}
}

// The usecase only returns known errors over HTTP, so the 500 branch needs a
// direct call to keep CodeInternal covered by a test.
func TestUnknownUsecaseErrorIsInternal(t *testing.T) {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	abortWithUsecaseError(c, errors.New("boom"))

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
	if got := decodeError(t, rec).Code; got != CodeInternal {
		t.Fatalf("code = %q, want %q", got, CodeInternal)
	}
}
```

改 `api/fengbao_test.go` 的两处断言，从 `strings.Contains` 改成精确 code：

- `TestAnalyseMapsPlaylistErrors`（157-210 行）：把 `if !strings.Contains(rec.Body.String(), tc.code)` 改成 `if got := decodeError(t, rec).Code; got != tc.code`，`tc.code` 的四个值改成 `CodeFengbaoInvalidPlaylist`、`CodeFengbaoUnsupported`、`CodeFengbaoUnsupported`、`CodeFengbaoUpstreamError`。
- `TestOpenEndpointMapsPlayerUnavailable`（139-155 行）：改成 `decodeError(t, rec).Code != CodeFengbaoPlayerUnavailable`。
- `TestAnalyseMissingURLEndpoint`（107-117 行）：改成精确断言 `CodeFengbaoBadURL`。

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./api -run 'ErrorCode|Rejects' -v`
Expected: FAIL，`undefined: CodeFengbaoBadURL`、`undefined: errorBody`（`decodeError` 引用了它）。

- [ ] **Step 3: 实现 `api/protocol.go`**

```go
package api

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// Error codes. The value is a stable contract with the frontend: it may be
// added to, never renamed. message is for humans and may change freely.
const (
	CodeNotFound                = "not_found"
	CodeMethodNotAllowed        = "method_not_allowed"
	CodeBadRequest              = "bad_request"
	CodeFengbaoBadURL           = "fengbao_bad_url"
	CodeFengbaoInvalidPlaylist  = "fengbao_invalid_playlist"
	CodeFengbaoUnsupported      = "fengbao_unsupported"
	CodeFengbaoPlayerUnavailable = "fengbao_player_unavailable"
	CodeFengbaoUpstreamError    = "fengbao_upstream_error"
	CodeInternal                = "internal_error"
)

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type errorResponse struct {
	Error errorBody `json:"error"`
}

// abortWithError writes the protocol error envelope and stops the chain.
func abortWithError(c *gin.Context, status int, code, message string) {
	c.AbortWithStatusJSON(status, errorResponse{Error: errorBody{Code: code, Message: message}})
}

// isAPIPath reports a path the API owns, including the bare /api prefix.
func isAPIPath(path string) bool {
	return path == "/api" || strings.HasPrefix(path, "/api/")
}
```

`api/fengbao.go` 同步改：

- 删除 36-43 行的 `errorBody` / `errorResponse` 类型和 133-135 行的 `abortWithError`。
- `abortWithUsecaseError`（116-131 行）的字符串换成常量：`"bad_url"` → `CodeFengbaoBadURL`，`"upstream_error"` → `CodeFengbaoUpstreamError`，`"invalid_playlist"` → `CodeFengbaoInvalidPlaylist`，`"unsupported"` → `CodeFengbaoUnsupported`，`"player_unavailable"` → `CodeFengbaoPlayerUnavailable`，`"internal_error"` → `CodeInternal`。
- `openInPlayer`（84-97 行）拆成两个分支：

```go
var request openRequest
if err := c.ShouldBindJSON(&request); err != nil {
	abortWithError(c, http.StatusBadRequest, CodeBadRequest, "request body must be a JSON object")
	return
}
if request.URL == "" {
	abortWithError(c, http.StatusBadRequest, CodeFengbaoBadURL, `request body must be {"url": "http(s)://..."}`)
	return
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `go test ./api -v`
Expected: PASS，全部用例绿。

- [ ] **Step 5: 提交**

```bash
git add docs/superpowers/specs/2026-12-05-api-response-protocol-design.md api/protocol.go api/protocol_test.go api/fengbao.go api/fengbao_test.go
git commit -m "响应协议：错误信封与 code 常量集中到 protocol.go"
```

---

### Task 2: 路由层的 404、405 与预检

**Files:**
- Modify: `api/router.go:16-30`
- Modify: `api/static.go:30-44`
- Modify: `api/cors.go`（删掉 `isAPIPreflight`）
- Test: `api/router_test.go`

**Interfaces:**
- Consumes: Task 1 的 `abortWithError`、`isAPIPath`、`CodeNotFound`、`CodeMethodNotAllowed`、`decodeError`。
- Produces: 路由层行为——`/api` 未注册路径返回 404 JSON，已注册路径的方法错误返回 405 JSON，所有 OPTIONS 在中间件层返回 204。

- [ ] **Step 1: 写失败测试**

在 `api/router_test.go` 追加：

```go
func TestRouterAPIUnknownPathReturnsJSON404(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/does-not-exist", nil)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
	if got := decodeError(t, rec).Code; got != CodeNotFound {
		t.Fatalf("code = %q, want %q", got, CodeNotFound)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("allow-origin = %q, want *", got)
	}
}

func TestRouterMethodNotAllowedReturnsJSON405(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/fengbao/analyze", nil)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusMethodNotAllowed)
	}
	if got := decodeError(t, rec).Code; got != CodeMethodNotAllowed {
		t.Fatalf("code = %q, want %q", got, CodeMethodNotAllowed)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("allow-origin = %q, want *", got)
	}
}

// Preflights must be answered before gin's method routing, or enabling 405
// turns them into 405 and the cross-origin JSON POST never leaves the browser.
func TestRouterOptionsPreflightIs204(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodOptions, "/api/fengbao/open", nil)
	req.Header.Set("Origin", "wails://wails")
	req.Header.Set("Access-Control-Request-Method", http.MethodPost)

	NewRouter(http.NotFoundHandler(), Deps{}).ServeHTTP(rec, req)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("allow-origin = %q, want *", got)
	}
}
```

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./api -run 'Router' -v`
Expected: `TestRouterAPIUnknownPathReturnsJSON404` 失败（body 是 HTML，`decodeError` 报 not an error envelope）；`TestRouterMethodNotAllowedReturnsJSON405` 失败（status = 404）；`TestRouterOptionsPreflightIs204` 当前通过——现在的 `NoRoute` 里还有 `isAPIPreflight` 分支。它是给 Step 3 接线做回归保护：CORS 没提到全局、或 `NoMethod` 抢在预检前面，它会红。

- [ ] **Step 3: 实现路由层**

`api/router.go`（16-30 行）：

```go
engine := gin.New()
// CORS runs before routing so preflights are answered here, not by the
// method-mismatch branch below (which would return 405 and fail the browser).
engine.Use(gin.Recovery(), corsMiddleware())
// Enabled so a wrong method gets 405 instead of 404; NoRoute handles the rest.
engine.HandleMethodNotAllowed = true
engine.NoMethod(func(c *gin.Context) {
	abortWithError(c, http.StatusMethodNotAllowed, CodeMethodNotAllowed, "method not allowed")
})
```

`api/static.go` 的 `registerWebRoutes`（30-44 行）在 `web.ServeHTTP` 之前加：

```go
// An API path must never fall through to the frontend handler: the caller
// parses JSON, and an HTML 404 would surface as an unrelated error.
if isAPIPath(c.Request.URL.Path) {
	abortWithError(c, http.StatusNotFound, CodeNotFound, "no such API route")
	return
}
```

同时删掉该函数里的 `isAPIPreflight` 分支。`api/cors.go` 删掉 `isAPIPreflight` 函数和不再使用的 `strings` 导入。`registerFengbaoRoutes`（`api/fengbao.go` 49-55 行）里的 `api.Use(corsMiddleware())` 删掉，`api := engine.Group("/api")` 保留。

- [ ] **Step 4: 跑测试确认通过**

Run: `go test ./api -v`
Expected: PASS。`TestCORSPreflight` 仍然 204，来源从 `NoRoute` 变成了全局中间件。

- [ ] **Step 5: 提交**

```bash
git add api/router.go api/static.go api/cors.go api/fengbao.go api/router_test.go
git commit -m "响应协议：API 404 与 405 返回 JSON，预检提到全局中间件"
```

---

### Task 3: 端点登记表护栏

**Files:**
- Modify: `api/protocol_test.go`（追加）
- Test: 同文件

**Interfaces:**
- Consumes: `newTestEngine`、`newPlaylistServer`、`stubLauncher`、`decodeError`、全部 code 常量。
- Produces: `apiEndpoints` 登记表与 `TestAPIEndpointProtocolCoverage`。新增 `/api` 路由不登记会让测试失败。

- [ ] **Step 1: 写护栏测试**

给 `api/protocol_test.go` 的导入补上 `io` 和 `net/url`，然后追加：

```go
// apiProbe describes one /api endpoint far enough to call it successfully and
// to know what a successful response must look like.
type apiProbe struct {
	method      string
	path        func(upstreamURL string) string
	body        func(upstreamURL string) string
	want        string // "json", "raw" (non-JSON body) or "empty" (204)
	contentType string // required when want is "raw"
}

var apiEndpoints = []apiProbe{
	{
		method: http.MethodGet,
		path: func(u string) string {
			return "/api/fengbao/analyze?url=" + url.QueryEscape(u+"/index.m3u8")
		},
		want: "json",
	},
	{
		method:      http.MethodGet,
		path:        func(u string) string { return "/api/fengbao/playlist?url=" + url.QueryEscape(u+"/index.m3u8") },
		want:        "raw",
		contentType: "application/vnd.apple.mpegurl",
	},
	{
		method: http.MethodPost,
		path:   func(string) string { return "/api/fengbao/open" },
		body:   func(u string) string { return `{"url":"` + u + `/index.m3u8"}` },
		want:   "empty",
	},
}

func TestAPIEndpointProtocolCoverage(t *testing.T) {
	upstream := newPlaylistServer(adPlaylist, http.StatusOK)
	defer upstream.Close()
	engine := newTestEngine(upstream, &stubLauncher{})

	registered := map[string]bool{}
	for _, r := range engine.Routes() {
		if isAPIPath(r.Path) {
			registered[r.Method+" "+r.Path] = true
		}
	}
	probed := map[string]bool{}
	for _, p := range apiEndpoints {
		bare := strings.SplitN(p.path(upstream.URL), "?", 2)[0]
		probed[p.method+" "+bare] = true
	}
	for key := range registered {
		if !probed[key] {
			t.Errorf("API route %s has no probe; register it in apiEndpoints", key)
		}
	}
	for key := range probed {
		if !registered[key] {
			t.Errorf("apiEndpoints lists %s but the router has no such route", key)
		}
	}

	for _, p := range apiEndpoints {
		t.Run(p.method+" "+p.path(upstream.URL), func(t *testing.T) {
			rec := httptest.NewRecorder()
			var body io.Reader
			if p.body != nil {
				body = strings.NewReader(p.body(upstream.URL))
			}
			req := httptest.NewRequest(p.method, p.path(upstream.URL), body)
			if p.body != nil {
				req.Header.Set("Content-Type", "application/json")
			}
			engine.ServeHTTP(rec, req)

			switch p.want {
			case "empty":
				if rec.Code != http.StatusNoContent {
					t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
				}
				if rec.Body.Len() != 0 {
					t.Fatalf("body = %q, want empty", rec.Body.String())
				}
			case "raw":
				if rec.Code != http.StatusOK {
					t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
				}
				if ct := rec.Header().Get("Content-Type"); ct != p.contentType {
					t.Fatalf("content-type = %q, want %q", ct, p.contentType)
				}
			case "json":
				if rec.Code != http.StatusOK {
					t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
				}
				if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
					t.Fatalf("content-type = %q, want JSON", ct)
				}
				if !json.Valid(rec.Body.Bytes()) {
					t.Fatalf("body is not JSON: %s", rec.Body.String())
				}
			default:
				t.Fatalf("probe %s %s has unknown want %q", p.method, p.path(upstream.URL), p.want)
			}
		})
	}

	// Every endpoint must also fail with the protocol envelope when the
	// request is malformed; exception endpoints are no exception here.
	for _, p := range apiEndpoints {
		t.Run("failure "+p.method+" "+p.path(upstream.URL), func(t *testing.T) {
			rec := httptest.NewRecorder()
			bare := strings.SplitN(p.path(upstream.URL), "?", 2)[0]
			req := httptest.NewRequest(p.method, bare, nil)
			engine.ServeHTTP(rec, req)

			if rec.Code >= 200 && rec.Code < 300 {
				t.Fatalf("malformed request succeeded with %d", rec.Code)
			}
			if got := decodeError(t, rec).Code; got == "" {
				t.Fatal("error envelope has an empty code")
			}
		})
	}
}
```

失败探针用 `strings.SplitN(path, "?", 2)[0]` 去掉 query，再发空 body：三条路由都会拿 `fengbao_bad_url` 或 `bad_request`。这是有意的——例外端点成功时不是 JSON，出错时必须还是 JSON。

- [ ] **Step 2: 跑测试确认通过**

Run: `go test ./api -run TestAPIEndpointProtocolCoverage -v`
Expected: PASS，两个子测试组全绿。

- [ ] **Step 3: 验证护栏真的会拦**

临时注释掉 `apiEndpoints` 里 `POST /api/fengbao/open` 那一项，Run: `go test ./api -run TestAPIEndpointProtocolCoverage`，Expected: FAIL with "API route POST /api/fengbao/open has no probe"。恢复该项。

- [ ] **Step 4: 提交**

```bash
git add api/protocol_test.go
git commit -m "响应协议：端点登记表护栏，新路由不登记即失败"
```

---

### Task 4: 前端拦截器

**Files:**
- Create: `frontend/src/lib/http.ts`
- Modify: `frontend/src/tools/fengbao/api.ts`
- Test: `pnpm typecheck` + 手工验证

**Interfaces:**
- Consumes: `API_BASE` from `@/config/app`。
- Produces:
  - `class ApiError extends Error { readonly code: string; readonly status?: number }`
  - `async function request<T>(path: string, init?: RequestInit): Promise<T>`

- [ ] **Step 1: 写 `frontend/src/lib/http.ts`**

```ts
import { API_BASE } from '@/config/app'

const REQUEST_TIMEOUT_MS = 35_000

type ErrorPayload = {
	error?: { code?: string; message?: string }
}

export class ApiError extends Error {
	readonly code: string
	readonly status?: number

	constructor(code: string, message: string, status?: number) {
		super(message)
		this.name = 'ApiError'
		this.code = code
		this.status = status
	}
}

export async function request<T>(
	path: string,
	init?: RequestInit,
): Promise<T> {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

	let response: Response
	try {
		response = await fetch(API_BASE + path, {
			...init,
			signal: controller.signal,
		})
	} catch {
		if (controller.signal.aborted) {
			throw new ApiError('timeout', '请求超时')
		}
		throw new ApiError('network_error', '无法连接本机服务，请确认 Unfurl 正在运行')
	} finally {
		clearTimeout(timer)
	}

	if (!response.ok) {
		let payload: ErrorPayload | undefined
		try {
			payload = (await response.json()) as ErrorPayload
		} catch {
			payload = undefined
		}
		if (payload?.error) {
			throw new ApiError(
				payload.error.code || 'unknown_error',
				payload.error.message || `请求失败（HTTP ${response.status}）`,
				response.status,
			)
		}
		throw new ApiError(
			'protocol_error',
			`请求失败（HTTP ${response.status}）`,
			response.status,
		)
	}

	if (response.status === 204) {
		return undefined as T
	}

	const contentType = response.headers.get('Content-Type') ?? ''
	if (!contentType.includes('application/json')) {
		throw new ApiError(
			'protocol_error',
			`响应不是 JSON（HTTP ${response.status}）`,
			response.status,
		)
	}
	return (await response.json()) as T
}
```

- [ ] **Step 2: 改 `frontend/src/tools/fengbao/api.ts`**

删掉 17-48 行的 `ErrorPayload` 和 `request`，改成从 `@/lib/http` 引：

```ts
import { request } from '@/lib/http'
```

文件保留 `Stats`、`AnalyseResult` 两个类型和 `analyse`、`openInIINA` 两个函数，函数体不变（内部已走新的 `request`）。

- [ ] **Step 3: 类型检查**

Run: `cd frontend && pnpm typecheck`
Expected: 无错误。

- [ ] **Step 4: 格式化**

Run: `cd frontend && pnpm format`
Expected: Biome 完成，`src/lib/http.ts` 和 `src/tools/fengbao/api.ts` 无剩余格式问题。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/lib/http.ts frontend/src/tools/fengbao/api.ts
git commit -m "响应协议：前端统一 request 拦截器与 ApiError"
```

---

### Task 5: 固化规则与端到端验证

**Files:**
- Modify: `AGENTS.md`（"约束"节之后、"更新"节之前新增一节）
- 验证：`wails3 dev` 手工清单

**Interfaces:**
- Consumes: Task 1–4 的全部改动。
- Produces: 项目级规则，后续会话自动加载。

- [ ] **Step 1: 在 `AGENTS.md` 加一节**

```markdown
## 本机 HTTP 响应协议

`/api/**` 的响应遵守 [响应协议](docs/superpowers/specs/2026-12-05-api-response-protocol-design.md)：

- 成功：2xx + 业务对象本身，不加信封；204 表示无内容。
- 失败：非 2xx + `{"error":{"code":"...","message":"..."}}`。code 形如 `<域>_<原因>`，发布后不改；message 只保证可展示，不保证稳定。
- 例外：Content-Type 非 JSON 的端点（目前只有 `/api/fengbao/playlist`）成功时不套信封，出错时仍返回 JSON 错误信封。
- 新增或修改 `/api` 路由，必须同步登记到 `api/protocol_test.go` 的 `apiEndpoints`，并跑 `go test ./api`。
- 前端不直接 fetch，一律走 `frontend/src/lib/http.ts` 的 `request<T>`。
```

- [ ] **Step 2: 全量测试**

Run: `go test ./... && cd frontend && pnpm typecheck`
Expected: 全部 PASS，无类型错误。

- [ ] **Step 3: 确认没有绕过拦截器的 fetch**

Run: `grep -rn "fetch(" frontend/src --include=*.ts --include=*.tsx`
Expected: 只有 `frontend/src/lib/http.ts` 一处。多出来的地方就是绕过协议的调用，改回 `request<T>`。

- [ ] **Step 4: 手工验证（`wails3 dev`）**

- 正常解析一个地址 → 结果区显示统计，无 toast 报错。
- 贴一个非 m3u8 地址 → toast 显示后端 `message`，不是 `请求失败（HTTP 422）` 这种兜底文案。
- 杀掉落单的 Unfurl 进程后再点解析 → toast 显示“无法连接本机服务，请确认 Unfurl 正在运行”。
- `kill -STOP <服务 pid>`，点解析，等 35 秒 → toast 显示“请求超时”；`kill -CONT <服务 pid>` 恢复。
- 点“用 IINA 播放” → IINA 打开，说明预检和跨源 POST 都通。

- [ ] **Step 5: 提交**

```bash
git add AGENTS.md
git commit -m "把本机 HTTP 响应协议写进项目规则"
```
