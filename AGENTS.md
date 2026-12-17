# Unfurl

Wails v3 + Go，React 19 + TS + Vite + Tailwind v4 + shadcn/ui（Base UI）。只做 macOS 和 Windows。

## 名称

- 显示名 `Unfurl`（CFBundleName），包 `unfurl.app`，可执行文件 `unfurl`
- module `local/unfurl`，Bundle ID `local.unfurl`
- 不加 `CFBundleDisplayName`，无效，已删

## 环境

- 前端用 pnpm，没有 npm
- 网络超时加代理：`http_proxy=http://127.0.0.1:7890 https_proxy=http://127.0.0.1:7890`

## 命令

```sh
wails3 dev                            # bin/unfurl.dev.app，端口 9245
wails3 package                        # bin/unfurl.app（macOS 只出 .app）
wails3 build GOOS=windows GOARCH=amd64  # bin/unfurl.exe，x86-64 便携版，CGO=0
```

## 产物

- 只出两个产物：macOS 的 `bin/unfurl.app`，Windows x86-64 的 `bin/unfurl.exe`。
- macOS 只打 `.app`，不打 dmg/pkg 安装器。
- Windows 只打 64 位便携 exe，不打 MSIX/NSIS 安装包；复制过去打开即用，WebView2 用系统自带运行时。
- Windows 必须显式指定 `GOARCH=amd64`：`wails3 build GOOS=windows` 默认跟随宿主架构，在 Apple Silicon 上会出 arm64 exe，不作为发布产物。`ARCH=amd64` 不被 `wails3 build` 识别，别用。

## 约束

- 交付不带告警：lint、类型检查、构建、测试、控制台和框架输出里的 warning 必须在提交前清零。warning 一律当错误处理，不许忽略、跳过，也不许改配置绕过「视作错误」的告警。
- 表单控件（`input`、`textarea`、`select` 等）必须有唯一的 `id` 或 `name`，不能只靠 `aria-label` 或 `placeholder`；封装 `ui/` 原语时在组件里兜底生成，业务代码里用原生控件时显式传入。
- 平台只有 darwin/windows：不加回 linux/ios/android 的 include 或 build 目录，也不加回 Docker。
- 改产品名、版本、Bundle ID 改 `build/config.yml`，再跑 `wails3 task common:update:build-assets`；不要手改 plist。
- 图标源是 `build/appicon.png`（矢量源 `build/appicon.svg`）；`build/appicon.icon` 会覆盖它，不要恢复。
- 前端代码改完必须跑 `cd frontend && pnpm format`，提交前再确认一次（Biome，配置在 `frontend/biome.json`；linter 关闭，只做格式化）。
- 组件按功能分目录：`layout/`（外壳）、`command/`（命令面板）、`settings/`（设置）、`ui/`（shadcn 原语）；全局 provider 放 `src/providers`。
- 内部工具代码放 `frontend/src/tools/<id>/`：页面、接口封装、子组件都收在该目录内，`index.ts` 默认导出页面组件。外链工具不建目录，只在 `src/tools/registry.ts` 登记 `url`。`registry.ts` 只放元信息和 `lazy(() => import('./<id>'))`，新工具不改路由和侧边栏。
- 捕获到的错误只有两条路：继续抛，或打印到控制台并带上原始错误对象。禁止空 `catch`；预期内的兜底打 `console.warn`，其余打 `console.error`。Go 里同理，不忽略 `err`。
- 需求优先用成熟开源方案解决：现有依赖、shadcn、常用库能覆盖的，不自己写。要自研或换库时，先说明候选方案、取舍和代价，确认后再动手。
- 界面组件优先用 shadcn 现成的，不要自己手写控件：缺什么就 `pnpm dlx shadcn@latest add <component>` 装进来，不要用 div 拼一个近似的东西。
- 项目用的是 shadcn 的 Base UI 版本（`components.json` 里 style 为 `base-nova`，`base` 为 `base`），不是 Radix：组合用 `render` 不用 `asChild`，toast 用 `toast.add()`，写法照已装组件和 Base UI 文档来。新组件保持和现有组件同一套颜色、圆角、间距、尺寸，不另造风格。
- 密度由 `html[data-density]` 控制，compact 会把 Tailwind 的 `--spacing` 调到 0.2rem，同时缩小 `--text-*` 字号。新组件用 spacing 和 text-* 工具类，别写死像素或字号，否则不跟随密度。
- bindings 由 wails3 生成，不手改；后端加服务后重新生成，并同步前端 import。
- 验证显示名用 `open bin/unfurl.app` + `lsappinfo find bundleID=local.unfurl`；直接跑 `Contents/MacOS` 里的可执行文件显示的是进程名。
- Dock 显示旧名是 LaunchServices 缓存：`lsregister -u <旧路径>`，必要时 `killall Dock`。
- 项目级 skill 在 `.dsh/skills/shadcn`，只对本仓库生效；需要项目状态时手动跑 `shadcn info --json`。
- 完成即收口：已完成的 plan 直接删除；已完成的 spec 删掉过时的过程内容、收敛成结论，并在开头标一行「状态：已实施（YYYY-MM-DD）」。

## 交互

前端交互按这四条来，新页面和后续改动都照此执行：

- 只有错误需要明显提示。成功、信息类不弹 toast，用界面本身反馈，比如结果区、图标状态、就地文案。
- 所有等待都要有加载态：按钮转圈或禁用、骨架屏、占位，不能出现点了没反应或看起来卡住的状态。
- toast 一律 top-center，位置和动画只在 `frontend/src/components/ui/toast.tsx` 里改，页面里不要另调。
- 页面状态来自接口的用 SWR 封装：挂载或随参数变化拉取的数据走 `useSWR`，fetcher 由 `frontend/src/providers/swr-provider.tsx` 统一配置；用户动作触发的请求走 `request<T>` 加局部 loading，两者不要混用。

## 文案

自用工具，界面不写介绍性文字。

- 不写应用名标题、工具描述、副标题、功能介绍、使用步骤。名称和图标已经说明是什么。
- 只在必要处写字：按钮和字段名、状态、错误、空态、不可逆操作的确认说明。
- 错误和确认说明只写发生了什么、影响范围、下一步；不写问候、致谢、祝愿和「希望能帮到你」。
- 新增页面默认不放说明段落；确实需要解释时，先说明理由再确认。

## 样式

- 颜色、阴影、字体只从 `frontend/src/index.css` 的 CSS 变量来。业务组件用语义类（`bg-background`、`text-muted-foreground`、`border-border`、`bg-primary`），不写 `#hex`、`rgb()`、`bg-blue-500`。`ui/` 下的 shadcn 原语保持上游写法，不为了 token 化去改。
- 缺样式值先找已有 token；确实要新值就加变量：颜色加在 `:root` 和 `.dark`，再在 `@theme inline` 注册成 Tailwind 类；阴影加在 `@theme` 的 `--shadow-*`，共用 `--shadow-color`。别在业务组件里写任意颜色值，布局尺寸除外。
- 扩展主题只在 `html[data-accent="…"]` 里覆盖主色相关变量（`--primary`、`--primary-foreground`、`--ring`、`--sidebar-primary`、`--chart-1`），背景、卡面、边框继续共用；亮暗仍由 `.dark` 控制，不复制整套调色板，也不在业务组件里加 `dark:` 颜色覆盖。
- 尺寸和间距用 spacing 类，跟随 `html[data-density]`，别写死 px（见「约束」里的密度说明）。

## 平台

macOS 最低版本 13.0。

同时要跑在三种环境：Windows 的 Wails 窗口（WebView2）、macOS 的 Wails 窗口（WKWebView）、普通浏览器打开的页面。

- 判断环境用 `index.html` 注入的 `hasWails`，不要靠 `window.runtime` 猜；平台判断统一从 `frontend/src/lib/platform.ts` 取 `isMac`、`isWindows`、`isWailsMac`、`isWailsWindows`，不要在组件里自己读 `navigator.userAgent`。新增的平台判断先加进 platform.ts 再复用。
- Wails 运行时 API（Clipboard、原生保存等）必须在 `hasWails` 里动态 import，并给浏览器兜底路径；浏览器里没有桥接，不能抛错或静默失败。
- 平台独有能力（IINA、mac 交通灯间距、原生保存）只在对应平台出现，其他平台给可用的替代（复制地址、直连下载、常规布局）。
- 后端平台差异用 build tag 或 `runtime.GOOS`，不把 macOS/Windows 专属调用放进共用文件。
- 改完按三端各过一遍交互和降级，不能只在当前系统验证。

## 本机 HTTP 响应协议

`/api/**` 的响应遵守 [响应协议](docs/superpowers/specs/2026-12-05-api-response-protocol-design.md)：

- 成功：2xx + 业务对象本身，不加信封；204 表示无内容。
- 失败：非 2xx + `{"error":{"code":"...","message":"..."}}`。code 形如 `<域>_<原因>`，发布后不改；message 只保证可展示，不保证稳定。
- 例外：Content-Type 非 JSON 的端点（playlist、订阅下载）成功时不套信封，出错时仍返回 JSON 错误信封。
- 例外：`GET /api/ws` 成功升级为 WebSocket（101）；缺 `Upgrade` 头、`id` 或 `name` 非法时返回 JSON 错误信封；升级后的错误走 WS 帧。
- 例外：`GET /api/trackpad/ws` 成功升级为 WebSocket（101）；控制服务未运行返回 403 `trackpad_permission_required`，缺 `Upgrade` 或 Origin 不允许返回 JSON 错误信封；升级后的错误走 WS 帧。
- 新增或修改 `/api` 路由，必须同步登记到 `api/protocol_test.go` 的 `apiEndpoints`，并跑 `go test ./api`。
- 主应用前端不直接 fetch，一律走 `frontend/src/lib/http.ts` 的 `request<T>`；播放器独立页例外，它用 `lib/http-core.ts` 和 `player/playlist.ts` 自己的抓取。
- 请求失败默认由 `request<T>` 弹 error toast 并抛出 `ApiError`；调用方要就地展示错误时，给 `request<T>` 传第三个参数 `{ silent: true }`，不要两处同时提示。其余调用方只 `await` 成功值。
- 所有接口返回的绝对地址都按本次请求的主机拼（`api/request.go` 的 `requestBaseURL`），不要写死 `127.0.0.1:12138`，不只是播放器和 m3u。Wails 窗口请求回环，生成的回环地址本机可用；局域网设备请求自己的地址，生成的结果在它那边也能用。`main.go` 只保留监听端口，不保留对外服务地址常量。

## 更新

- 前端 `pnpm update --latest`，Go `go get -u ./... && go mod tidy`，改完跑 `wails3 package` 和 `wails3 build GOOS=windows GOARCH=amd64`。
- `@wailsio/runtime` 跟 Wails 版本对齐。
