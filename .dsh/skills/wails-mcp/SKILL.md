---
name: wails-mcp
description: 当需要驱动或测试运行中的 Unfurl（Wails v3）时使用：带 mcp 构建标签启动应用、连接 127.0.0.1:9099/mcp、用 DOM 查询/点击/输入/JS 求值/调用绑定方法/等待事件等工具做 UI 验证；也用于配置 MCP 客户端、排查连不上或点击无效。
---

# Wails MCP

Wails v3 内置 MCP server，只在带 `mcp` 构建标签时编译进二进制。它绑定 loopback，用 streamable HTTP 暴露工具，客户端可以操作**运行中**的应用。当前仓库用 Wails v3.1.0，工具集与下文一致。

## 启用

本仓库 dev 前端端口是 9245：

```sh
# 带 MCP 启动开发模式；dev 日志出现 MCP server started 即成功
WAILS_MCP=1 wails3 dev -config ./build/config.yml -port 9245
```

`WAILS_MCP` 取 `1`、`true`、`on` 或 `yes` 时，CLI 自动加 `mcp` 标签（通过 `EXTRA_TAGS` 传给 Taskfile）。端点默认 `http://127.0.0.1:9099/mcp`。

需要带 MCP 的构建时：

```sh
WAILS_MCP=1 wails3 build
```

macOS 上产出的是 `bin/unfurl` 裸二进制，不是 `bin/unfurl.app`（app 包走 `wails3 package`）。production 构建会丢弃日志，确认服务只能靠 `curl http://127.0.0.1:9099/` 或已连上的 `app_info`。这个产物只用于测试，**不要当发布包分发给用户**。

## 连接

- Claude Code：`claude mcp add --transport http unfurl http://127.0.0.1:9099/mcp`
- 任意 MCP 客户端：transport 选 streamable HTTP，URL 同上。loopback 且没设 token 时无需认证。
- DSH：需要启用一个指向该 URL 的 `@deepseek-ai/dsh-mcp-client` 配置（config-only bundle，走 DSH 的插件安装流程，或加到 profile 的 patch 层）。插件 config 形如：

```yaml
- insert:
    - id: unfurl-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: unfurl
        transport: streamable-http
        url: http://127.0.0.1:9099/mcp
        failOnStartupError: true
```

先启动应用，再让 DSH 连接；`failOnStartupError` 默认 `false`，连接失败时插件照样启动、只是没有工具，设成 `true` 会直接报插件激活失败。这一步会改用户 profile，先跟用户确认，新会话生效。

工具名带命名空间前缀：DSH 会显示成 `mcp__<serverName>__<tool>`，示例配置下是 `mcp__unfurl__app_info`、`mcp__unfurl__dom_query`；Claude Code 这类客户端也用同样的前缀风格。裸名 `app_info` 只是 MCP 协议层的名字，具体以客户端工具列表为准。设了 token 时 DSH 配置加：

```yaml
        headers:
          Authorization: 'Bearer <token>'
```

## 工具

下表是 MCP 协议里的裸名；DSH 里按上面的规则加前缀。

| 工具 | 用途 | 关键参数 |
| --- | --- | --- |
| `app_info` | 平台、架构、窗口列表、MCP 端点；不含页面 URL | 无 |
| `windows_list` | 窗口几何与状态 | 无 |
| `window_control` | focus、show、hide、close、center、maximise、unmaximise、minimise、unminimise、restore、fullscreen、unfullscreen、toggle_fullscreen、reload、force_reload、open_devtools、set_size、set_position、set_title、set_url、set_zoom、set_always_on_top | `action` 必填；尺寸 `width`/`height`，位置 `x`/`y` |
| `js_eval` | 在页面里执行 JS 并返回值 | `js`（async 函数体，用 `return`），`timeout_ms` |
| `dom_html` | 整页或匹配元素的 HTML | `selector`，`max_bytes`（默认 100000） |
| `dom_query` | 按 CSS 选择器找元素，返回 `{count, returned, elements[]}` | `selector` 必填，`limit`（默认 25） |
| `screenshot_dom` | 可见页面的结构快照，含 `url`、`title`、viewport、焦点元素，不是像素截图 | `max_depth`（默认 12） |
| `mouse_move` | 动画光标移到坐标或元素 | `selector` 或 `x`+`y` |
| `mouse_click` | 点击并派发完整指针事件 | 同上；`button`、`count`（2 为双击）、`modifiers` |
| `mouse_drag` | 拖拽，支持 HTML5 拖放 | `from_selector`/`from_x`/`from_y` 和 `to_*` |
| `mouse_scroll` | 在指定位置滚动 | `selector` 或 `x`+`y`；`delta_x`、`delta_y` |
| `keyboard_type` | 逐字符输入，兼容 React 受控组件 | `text` 必填；给了 `selector` 会先点击该元素再输入，`delay_ms` |
| `keyboard_press` | 按单个键 | `key` 必填（Enter、Tab、Escape、ArrowDown…），`modifiers` |
| `call_bound_method` | 调用绑定的 Go 服务方法 | `name`（`包路径.类型.方法`），`args` |
| `emit_event` | 触发 Wails 事件 | `name`、`data` |
| `wait_for_event` | 等待 Wails 事件并返回数据 | `name`、`timeout_ms`（默认 30000） |

窗口参数统一叫 `window`，值是 `WebviewWindowOptions.Name`。省略时操作当前聚焦窗口，没有聚焦窗口则用第一个。

`dom_query` 的 `elements` 每项有 tag、id、classes（数组）、text、value、bounds、visible。

拖拽的目标参数带前缀：起点 `from_selector`/`from_x`/`from_y`，终点 `to_selector`/`to_x`/`to_y`。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `WAILS_MCP` | 未设 | `1`/`true`/`on`/`yes` 时 CLI 自动加 `mcp` 标签 |
| `WAILS_MCP_HOST` | `127.0.0.1` | 绑定地址；非 loopback 必须配 token，否则启动失败 |
| `WAILS_MCP_TOKEN` | 未设 | 设置后 `/mcp` 要求 `Authorization: Bearer <token>`；`/` 状态和 `/eval-result` 回调不校验 |
| `WAILS_MCP_PORT` | `9099` | 端口；`0` 表示随机空闲端口，dev 日志会打印实际地址 |
| `WAILS_MCP_TIMEOUT` | `30000` | JS 求值默认超时，毫秒 |
| `WAILS_MCP_HIDE_CURSOR` | 未设 | `1`/`true` 时隐藏动画光标 |

改端口后客户端 URL 不会自动发现，要同步改配置；随机端口只适合 dev，production 没有日志可查。

## 本仓库适配

单窗口，`main.go` 没设 `Name`，所有工具省略 `window`。窗口 1000x618，最小 780x580，隐藏式标题栏。

当前前端可用的定位符：

```
设置按钮        [data-slot=sidebar-footer] button
设置对话框      [data-slot=dialog-content]
主题/密度按钮   [data-slot=dialog-content] [data-slot=button]（会命中关闭按钮，先看 text）
命令输入框      input[data-slot=command-input]
命令项          [data-slot=command-item]
侧栏状态        [data-slot=sidebar] 的 data-state；折叠时先点 [data-slot=sidebar-trigger]
```

改组件后这些选择器会失效。`dom_query` 只按 CSS 选择器查，不支持文本过滤；要按文本定位，用 `js_eval` 找元素并返回中点，再传给 `mouse_click` 的 `x`/`y`：

```js
const el = [...document.querySelectorAll('[data-slot=dialog-content] [data-slot=button]')]
  .find((b) => b.textContent.trim() === '深色');
const r = el.getBoundingClientRect();
return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
```

绑定方法：`internal/` 下的 service 目前只有占位，`main.go` 没有注册绑定服务，`call_bound_method` 暂时不可用。加服务后跑 `wails3 generate bindings`，方法名是「包导入路径.类型.方法」：服务放在 `internal/service` 就是 `local/unfurl/internal/service.GreetService.Greet`，放在 `package main` 才是 `main.GreetService.Greet`。以生成文件里 `$Call.ByName("...")` 的字符串为准。

dev 时前端由 Vite 提供（9245），MCP 是 9099，两者不冲突。改 Go 代码触发应用重启，MCP 连接会断，重连即可；前端改动走 HMR，连接不断。

Windows 交叉构建 `CGO=0`；MCP server 是纯 Go，能编译，但要连上得在 Windows 本机运行该实例。

## 验证流程

1. `app_info` 确认应用在跑、窗口存在；页面 URL 用 `screenshot_dom` 的 `url` 或 `js_eval` 的 `location.href`，`app_info` 不返回 URL。
2. `screenshot_dom` 或 `dom_query` 定位控件，不要凭坐标猜。
3. 用 `mouse_click` / `keyboard_type` 操作。输入框优先用 `keyboard_type` 的 `selector`，它会先点击再逐字符输入。
4. 断言用 `dom_query`、`dom_html` 或 `js_eval`；事件类断言用 `wait_for_event`。
5. 操作没生效时先 `dom_html` 看实际渲染结果，再检查覆盖层和可见性。

`js_eval` 的代码是 async 函数体：

```js
// 可以 await；用 return 返回值，结果必须能 JSON 序列化
const el = document.querySelector('[data-testid="save"]');
return { text: el?.textContent, visible: !!el && el.offsetParent !== null };
```

需要在页面里调用前端 runtime 时，在 `js_eval` 里 `await import('/wails/runtime.js')`。

## 安全

- 默认只绑 `127.0.0.1`。设 `WAILS_MCP_HOST=0.0.0.0` 时必须配高熵 `WAILS_MCP_TOKEN`，否则启动失败。
- 不带 `mcp` 标签的构建里没有这段代码；`WAILS_MCP=1 wails3 build` 的产物带着完整控制能力，不能分发。
- 别把 9099 暴露到公网；远程测试用 SSH 隧道或 TLS 反向代理。
- 工具权限等同本机当前用户：能读 DOM、执行 JS、点击、调用 Go 方法。

## 排错

- 日志没有 `MCP server started`：确认 `WAILS_MCP=1` 传给了 `wails3` 进程，并看应用日志而不是 Vite 日志。production 构建本来就不打日志，改用 `curl http://127.0.0.1:9099/`。
- 应用启动失败，报 `mcp: failed to listen`：9099 被占用。换 `WAILS_MCP_PORT=9200`，或设 `WAILS_MCP_PORT=0` 用随机端口。
- 连不上：先 `curl http://127.0.0.1:9099/` 看状态 JSON，再检查客户端 transport 是不是 streamable HTTP。
- DSH 里没有 `mcp__unfurl__*` 工具：确认应用先启动、插件配置在新会话里生效，`failOnStartupError: true` 时看 DSH 的插件启动错误。
- 页面空白或元素找不到：dev 前端可能还没编译完，等 Vite 就绪再操作，确认 URL 是 `/`。
- 点击无反应：元素可能被遮挡或不在视口。用 `selector` 让工具滚入视口，或用 `screenshot_dom` 看实际布局。
- 工具名不存在：确认连的是应用内 9099，不是 `wails3 mcp` CLI，那是项目生命周期的另一套工具。

## 边界

- 内置 MCP server 是实验特性，工具和参数可能随 Wails 版本变。以当前安装的 v3.1.0 源码为准：`$(go env GOMODCACHE)/github.com/wailsapp/wails/v3@v3.1.0/pkg/application/mcp_tools_enabled.go`。
- `wails3 mcp` CLI 做项目生命周期自动化（初始化、构建、诊断、任务），不操作运行中的界面，两套不要混。
- 官方文档：https://wails.io/guides/mcp-service/
