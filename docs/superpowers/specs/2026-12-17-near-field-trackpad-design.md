# 近场触摸板设计

状态：已实施（2026-12-18）

## 意图

在「近场」组增加「触摸板」工具。手机或其他设备的浏览器打开 Unfurl 后，进入触摸板工具页，通过 WebSocket 控制运行 Unfurl 的这台 Mac。输入行为、手势和显示器睡眠唤醒的处理参考 [macpad](https://github.com/zhu-hong/macpad)（MIT），不引入 RobotGo。

## 目标

- 触摸板做成和「同频」一样的内部工具页，不做独立页面，不显示二维码，不做访问令牌。
- 应用启动时检查辅助功能权限；没有权限就不开启触摸板的输入注入和控制会话。
- 每次进入工具页时检查权限：有权限直接显示触控面，没有权限显示授权提示。没有权限时工具页不显示触控面。
- 权限提示页提供「我已授权」；只有点击它才查询权限。查询成功后显示「授权成功」和「前往触摸板」，由用户点击进入触控面，不自动跳转。
- 「前往授权」只在 Unfurl 桌面窗口显示，通过 Wails 绑定打开 macOS 系统设置，不暴露 HTTP 入口。手机和浏览器不显示。
- 输入支持单指移动、左键、右键、拖拽、双指滚动、双指捏合缩放、惯性和键盘文字输入/回车/退格。设置存浏览器 localStorage。
- 系统醒着但所有在线显示器都睡眠时，第一段输入只用于唤醒，不点击、拖动、滚动或输入文字；文字和按键草稿保留，提示用户重新发送。
- 同一时间只有一个控制器。进入页面时如果已有其他设备控制，不自动接管，显示占用提示；用户点击「接管控制」后才直接替换当前控制器、释放旧连接按住的按键。断线、失焦、页面隐藏和退出都释放按键。
- 支持多显示器边界、Unicode 文本、2000 个 UTF-16 单元上限和 macOS 27 的拖拽事件约束。
- Windows 上隐藏触摸板入口，只保留能编译的空实现。

## 非目标

- 快捷键、更多特殊按键、三指手势、锁屏或登录界面控制。
- 剪贴板读写、文件传输、多个控制器并行。
- 公网访问、HTTPS、二维码、访问令牌、账号体系。
- 手势说明弹层和引导文案。
- 整机睡眠时的远程唤醒或锁屏解锁。
- 留存命令历史或重启后恢复会话。

## 约束

- 不加令牌是明确选择；同网段任意客户端都能控制。WS 仍做 Origin 校验，只允许同源页面、Wails 和本机回环页面连接，但这只挡住浏览器里的其他网站，挡不住非浏览器客户端。
- 平台只有 macOS 和 Windows；macOS 的真实实现用 `darwin && cgo`，其他构建为空实现。
- 输入注入直接用 CoreGraphics，不引 RobotGo。文本按 Unicode 字素簇分块，需要 `github.com/rivo/uniseg`。
- 权限检查不带定时器，也不在窗口激活、页面重新可见时自动触发；只由启动、进入工具页和点击「我已授权」触发。
- 工具入口仍由 `registry.ts` 登记到「近场」，不改路由表。触摸板设为不保活，切走时卸载，返回时重新挂载并检查权限。
- Windows 隐藏入口由服务端能力查询驱动，侧栏和命令面板共用同一份过滤。
- 界面遵守项目的 Base UI / shadcn、语义颜色、密度和文案约定；只写状态、错误、按钮和必要的下一步。

## 方案

### 页面形态

触摸板是 `frontend/src/tools/trackpad/` 下的内部工具，`registry.ts` 登记为 `trackpad`、「触摸板」、「近场」、`Touchpad` 图标、`layout: fill`、`hideHeader: true`、`keepAlive: false`，并使用服务端 `trackpad` 能力。

工具页保留 Unfurl 的侧栏和顶栏，和同频一致。它根据权限在同一个路由里显示检查中、授权提示（含成功状态）和触控面；触控面被其他设备控制时显示占用提示和「接管控制」按钮。没有权限时不会挂载 WebSocket。

`$toolId.tsx` 对 `keepAlive: false` 的工具在切走后不渲染，从 DOM 卸载；返回时重新挂载，因此权限检查、WebSocket 连接和手势状态都从干净状态开始。其他工具保持现有的保活行为。

全屏填充工具页由公共布局统一提供四边 `p-2` 内边距；聊天和触摸板页面不再各自加外层 padding。

### 权限流程

触摸板的「控制服务」指输入注入和 WebSocket 控制会话；HTTP 服务、工具页、同频和其他工具照常运行。

1. `main.go` 在启动 HTTP 前调用一次 `trackpad.Service.Refresh()`。`Supported()` 只表示平台有实现；`Trusted()` 调 `AXIsProcessTrusted()`。只有可信才把服务置为运行。
2. 进入工具页时前端调用 `POST /api/trackpad/check`，服务端检查权限并返回 `supported`、`trusted`、`running`。页面按 `supported`、`trusted` 显示不支持、授权提示或触控面。这个请求是页面进入时的检查，也是唯一会启动未运行控制服务的页面入口。
3. 没有权限时页面显示「前往授权」和「我已授权」。`前往授权` 仅在 `isWailsMac` 时出现，调用 Wails 绑定；后端先让系统登记 Unfurl 的辅助功能请求，再打开对应系统设置页。浏览器和手机不显示这个按钮。
4. `我已授权` 在所有端都有，点击才重新调用 `POST /api/trackpad/check`。成功时显示「授权成功」和「前往触摸板」，点击后在同一工具页切到触控面；失败留在提示页并显示查询结果。成功不自动跳转。
5. 不做后台定时查询；应用窗口重新激活、页面重新可见和 WS 网络断开都不触发权限查询。只有页面进入、「我已授权」和触控面出错后的「重新检查」会查权限。
6. 服务端 `Refresh()` 发现权限被撤销时停止控制会话、释放按键，并用应用关闭码 4004 关闭当前 WS。触控面收到关闭后显示权限错误；点「重新检查」才再次查询，未通过就回到授权提示页。
7. 应用退出时关闭当前会话、释放按键，并把权限状态置为未运行。

没有权限时 `GET /api/trackpad/ws` 在握手前返回 403 错误信封 `trackpad_permission_required`。控制会话创建时用例层还会再次校验运行状态，避免竞态。浏览器不能读取握手状态码，因此正常页面总是先走 check 接口；已经有会话的页面由服务端以 4004 关闭。

### 输入

`internal/platform/input` 封装 CoreGraphics 和辅助功能权限：

- 光标位置用 `CGEventCreate` + `CGEventGetLocation`，显示器矩形用 `CGGetActiveDisplayList` + `CGDisplayBounds`；每次移动把坐标夹到最近的显示器有效范围，避免 Dock 命中测试失效。
- 移动、拖拽和点击都用 `CGEventPost(kCGSessionEventTap, …)`。从 session tap 投递可避开 macOS 辅助功能缩放对 HID tap 指针坐标的重写。鼠标按下的 down、drag、up 共享事件号；显式拖拽的按下 `clickState` 固定为 1，轻点点击按连击次数写；移动在按下期间发 drag 事件。
- 缩放视口跟随：发送鼠标事件前，运行时动态加载 SkyLight 的 `SLSGetZoomParametersForDisplay` / `SLSSetZoomParametersForDisplay`，读取光标所在显示器的视口中心和倍率。目标点超出视口、留 8pt 边距时，把视口中心按最小距离平移到能包含目标点，再投递鼠标。平滑设置原样写回；接口缺失时退化为不平移。每台显示器单独读取和写入，避免多显示器下被全局边界夹错。
- 点击用同一事件号的 down/up；支持 left/right/middle。轻点的 `clickState` 按系统双击间隔和 4pt 位置容差累计（Carbon `GetDblTime` 运行时解析，失败时用 0.5 秒），down/up 共用该次数；按下与抬起之间保持 50ms，避免 Wails 的标题栏原生拖动在瞬间点击时触发 AppKit 警告。滚动用 `CGEventCreateScrollWheelEvent`、像素单位，`wheel1 = dy`、`wheel2 = dx`，和 macpad 使用的 RobotGo v1.3.9 一致。缩放用同一 API 的单轴滚轮，设置 Control 修饰键并写入私有缩放事件类型字段，触发系统无障碍缩放。
- 文本每条 `CGEventKeyboardSetUnicodeString` 发送一个块；块由 Go 侧按字素簇切分并切到不超过 16 个 UTF-16 单元，换行单独成块，块间休眠 8ms，不发剪贴板。回车发虚拟键码 36，退格发虚拟键码 51。
- `Trusted()` 用 `AXIsProcessTrusted()`；只有「前往授权」触发的 Wails 方法会发起授权请求并打开设置页。
- 真实实现只在 `darwin && cgo` 编译；其他平台返回不支持，但保持接口和构建。

### 输入控制器和会话

`internal/usecase/trackpad.Service` 通过接口拿平台能力，测试用替身注入器：

```go
type Input interface {
	Supported() bool
	Trusted() bool
	OpenAccessibilitySettings() error
	AllDisplaysAsleep() (bool, error)
	DeclareUserActivity() error
	MoveRelative(dx, dy int) error
	Scroll(dx, dy int) error
	Zoom(dy int) error
	Click(button string) error
	MouseDown(button string) error
	MouseUp(button string) error
	TypeText(chunks [][]uint16) error
	KeyTap(key string) error
}

type Conn interface {
	Send(payload []byte) error
	Close(code int, reason string)
}
```

`Service` 保存 `running`、当前会话、小数位移/滚动/缩放余量、按住的鼠标键和显示器睡眠门控。所有注入在同一把锁下串行执行。`Refresh()` 启动/停止并返回状态；`Join(conn, takeover)` 在有人控制且 `takeover=false` 时返回 `ErrControlled`，不释放按键也不关闭旧连接；只有 `takeover=true` 才释放旧按键并替换，旧连接收到 4003。`Leave()` 仅在离开的是当前会话时释放；`Handle()` 检查会话、先过显示器睡眠门控，再累计小数位移并调用注入器；`Close()` 在退出时释放并关闭当前会话。`Text` 的确认字符数按 rune 计；`typed`/`keyed`/`awake` 帧由 API 层组装。

### WebSocket 协议

端点：`GET /api/trackpad/ws`。普通连接不带参数；只有用户点击「接管控制」才带 `takeover=1`。没有路径参数和令牌。

客户端到服务端的文本帧：

```json
{"type":"move","dx":1.5,"dy":-2}
{"type":"scroll","dx":0,"dy":12.5}
{"type":"zoom","dy":6}
{"type":"click","button":"left"}
{"type":"down","button":"left"}
{"type":"up","button":"left"}
{"type":"text","text":"你好\n世界"}
{"type":"key","key":"enter"}
{"type":"key","key":"backspace"}
{"type":"ping"}
```

服务端到客户端：

```json
{"type":"typed","chars":5}
{"type":"keyed","key":"enter"}
{"type":"pong"}
{"type":"awake"}
{"type":"error","code":"trackpad_bad_message","message":"消息格式不对"}
```

校验：只接受文本帧；JSON 拒绝未知字段；`move`/`scroll` 的位移有限且绝对值不超过 4096，不允许同时带按钮、文字或键；`zoom` 只接受有限且绝对值不超过 4096 的 `dy`；`click`/`down`/`up` 只接受 `left`、`right`、`middle`；`text` 非空、不含 NUL、UTF-16 长度不超过 2000；`key` 只接受 `enter`、`backspace`。`ping` 只回 `pong`。无效文本帧只回 `trackpad_bad_message` 错误帧并忽略，非文本帧同样回错误帧后继续读取，连接保持；注入失败回 `trackpad_input_failed` 并关闭（1011）；`ErrSuperseded` 静默结束旧读循环。

已有控制者时，不带 `takeover=1` 的新连接在握手后立即以 4005 关闭，不替换旧控制者；带 `takeover=1` 的连接直接替换当前控制者，旧连接收到 4003。用户不需要在旧设备上确认。

所有在线显示器睡眠时，输入命令只唤醒显示器，服务端回 `awake` 帧，不回对应的 `typed`/`keyed`，也不执行注入。读上限 64 KiB，写超时 5 秒。服务端每 30 秒发 WS ping；前端每 15 秒发应用层 ping，30 秒没有收到任何帧就关闭重连。当前会话关闭码：1001 退出、4003 被新控制器接管、4004 权限失效或未开启、4005 控制权被占用。

前端收到 `trackpad_bad_message` 时拒绝当前待确认请求，用 top-center error toast 显示服务端消息和「这条消息已忽略，连接保持。」，连接不关闭；其他错误帧或 4003/4004/1011 时停止自动重连并显示错误；收到 4005 时进入占用状态，显示「触摸板正在被其他设备控制」和「接管控制」按钮。只有点击按钮才建立带 `takeover=1` 的新连接并立即替换当前控制者；之后的自动重连不带 `takeover=1`。收到 `awake` 时丢弃当前触摸手势，键盘文字/按键请求保留草稿并提示重新发送。网络断开按 1 秒到 5 秒退避自动重连。键盘文字/按键请求等待服务端确认，确认前按钮禁用；连接断开时拒绝尚未完成的请求。

### 传输和外部连接

- `POST /api/trackpad/check` 返回 `{supported,trusted,running}`，是启动/停止控制服务的唯一 HTTP 入口。
- `GET /api/capabilities` 返回 `{trackpad}`，供前端过滤入口，不表示当前权限。
- 前端和工具页在 Wails 和浏览器里都用 `API_BASE` 拼 WS 地址。
- WS Origin 校验允许空 Origin（非浏览器客户端）、与请求 Host 相同的源、`wails://`、`wails.localhost` 和回环地址（Vite 开发端口）；其他来源拒绝。校验函数单独单测。接受连接时设置 `InsecureSkipVerify`，因为来源已经由这段逻辑校验。
- 新增 HTTP 路由和错误码同步登记到 `api/protocol_test.go`；`/api/trackpad/check`、`/api/capabilities` 在通用成功探针里覆盖，WS 用升级探针覆盖。

### 前端

`frontend/src/tools/trackpad/`：

- `api.ts`：check 请求和 Wails 打开设置绑定；后者只在 `isWailsMac` 时动态 import 生成的绑定。
- `trackpad-page.tsx`：每次挂载检查权限，处理检查中、不支持、授权提示、授权成功和触控面状态，以及「前往授权」「我已授权」「前往触摸板」。所有等待都有按钮禁用或加载态，错误就地显示。
- `gestures.ts`：不依赖 DOM 的手势识别和惯性计算。单指移动；单指轻点左键；双指轻点右键；轻点第二下后按住移动触发拖拽；双指按质心滚动或按两指间距捏合；快速双指松手产生惯性速度。首次触摸只停止惯性，不触发点击；拖拽中加第二指结束拖拽。参数和 macpad 一致（轻点 400ms、移动阈值 10px、双击窗口 350ms、双击距离 28px、惯性最小速度 35、速度上限 5000、衰减 0.32s），用独立实现。
- `connection.ts`：建连、心跳、退避重连、错误/关闭码分类、控制占用状态、显式接管、文字/按键确认请求和 `awake` 事件。
- `use-trackpad-connection.ts`：共享连接和 StrictMode 延迟释放；订阅 `awake` 并暴露版本号，供触控面重置当前手势。
- `use-fullscreen.ts`：全屏开关；Wails 走原生窗口全屏，浏览器请求整个文档全屏，不支持时退化为页内全屏；原生全屏被系统退出时同步退出覆盖层。
- `glow-cursor.tsx`：从 React Bits 移入的 GlowCursor，WebGL2 荧光拖尾和点击爆发；在原件上按 `pointerId` 维护多个指针和发射器，支持多指同时拖尾。许可声明在同目录 `GLOW_CURSOR_LICENSE.md`。
- `use-glow-palette.ts`：从 `--primary` 和 `.dark` 同步荧光颜色与明暗，监听主题切换。
- `touchpad.tsx`：触控面、Pointer Events、动画帧合并、拖拽释放、惯性循环、灵敏度/反向滚动、捏合缩放、荧光、全屏、设置和键盘面板入口；状态点和键盘/设置/全屏按钮浮在触控面顶部两角，不占独立头部行；页面隐藏/失焦释放按键，收到 `awake` 时重置当前手势，卸载关闭连接。
- `keyboard-sheet.tsx`：Textarea、字数、发送到 Mac，以及固定并排的退格、回车两颗功能键；发送按钮独占一行，功能键各占半行。按 `visualViewport` 调整底部位置和最大高度；等待确认时不清空、不重复发送；收到 `awake` 时保留草稿并提示重新发送。按钮点击不抢走 Textarea 焦点。
- `settings-sheet.tsx`：灵敏度滑块（1–5）、反向滚动和惯性开关，修改即保存 localStorage 并停止惯性。
- `settings.ts`、`frames.ts`：设置读取/校验和服务端帧解析，配 Vitest。

页面没有手势说明、应用名、功能介绍或默认说明段落。连接状态、权限错误、字数、发送结果和按钮是唯一文案。设置/键盘用底部 Sheet，键盘面板需要 SheetTitle。输入控件使用 shadcn 的 Slider、Switch、Label，必要时通过 `pnpm dlx shadcn@latest add` 安装，不手写控件。

### 全屏

顶部悬浮工具栏提供全屏按钮。Wails 下调用原生窗口全屏，浏览器下尝试请求整个文档全屏；没有 HTML Fullscreen API 或请求失败时保留页内全屏。进入后触摸板页外层固定在视口上并覆盖侧栏和顶栏，触摸板占满剩余空间；设置/键盘 Sheet 仍通过 portal 在顶层可用。系统退出原生全屏时通过事件同步退出页内全屏；点击退出按钮、卸载或由本页发起的全屏结束也会恢复布局。全屏切换不重连、不查询权限。

### 荧光

触控面在已连接时叠加一层 React Bits GlowCursor 画布。画布 `pointer-events: none`，不改动 Pointer Events 和手势路径；颜色取 `--primary`，明暗跟随 `.dark`。Wails 使用 high 画质，浏览器使用 medium。本地修改原件，按 `pointerId` 分别维护指针和发射器，每根手指都有自己的拖尾；指针抬起后尾部继续收尾约 180ms，多指点击爆发保留。断开连接或卸载时画布一起卸载；WebGL2 或 `EXT_color_buffer_float` 不可用时组件不绘制，触控功能保持原样。原件和许可声明都在同目录。

### 双指捏合缩放

两根手指各自移动超过阈值后，按两指间距变化和质心位移判断本次手势：间距变化明显大于质心位移时锁定为捏合，否则锁定为滚动，选定后本次手势不再切换。如果两指都按下后，第一根手指开始移动而另一根超过约 80ms 仍未跟上，则按滚动处理；手指停住后再开始动作不会提前落成滚动。捏合期间不发滚动和松手惯性，按两指间距变化发送 `zoom` 命令。Mac 端累计小数增量，通过 `CGEventCreateScrollWheelEvent` 发送单轴像素滚轮事件并设置 Control 修饰键，再把事件的私有类型字段（`kCGSEventTypeField=55`）写成 `kCGSEventZoom=28`；macOS 27 只把这种显式标注的事件交给辅助功能缩放，普通合成的 Control+滚轮不会触发。使用该功能需要系统开启辅助功能缩放并把修饰键设为 Control；应用不修改系统设置。

### 屏幕睡眠唤醒

`CGGetOnlineDisplayList` 和 `CGDisplayIsAsleep` 判断显示器状态：至少有一块在线显示器且全部睡眠时才进入门控；没有在线显示器或任意一块显示器醒着时照常注入。门控通过 `IOPMAssertionDeclareUserActivity` 让显示器重新亮起，不会解锁屏幕；整机睡眠时进程收不到输入。

门控在 `Service.Handle` 调用注入器之前执行，按输入批次工作：相邻输入间隔小于 300ms 视为同一批。第一批输入会唤醒显示器并全部丢弃，即使唤醒在批次中途完成也不注入，直到输入停顿超过 300ms 才重新检查；如果显示器仍在睡眠，每秒最多重试一次唤醒。命中门控时清掉小数位移并返回 `Ack{Awake:true}`，API 回 `awake` 帧。交互语义参考 macpad（MIT），许可声明见 `internal/usecase/trackpad/MACPAD_LICENSE.md`。

### 能力过滤

`frontend/src/lib/capabilities.ts` 定义 `trackpad` 能力键和纯过滤函数；`useCapabilities` 用 SWR 读取 `/api/capabilities`。能力未知时不显示依赖能力的工具，避免 Windows 上闪烁。侧栏和命令面板使用同一过滤结果，组内没有可见工具就不显示该组；`registry.ts` 只登记元数据和 lazy 组件。

### 平台和 Wails

`internal/platform/input` 的 `OpenAccessibilitySettings` 在真实实现里调用一次带提示的 `AXIsProcessTrustedWithOptions`，再按系统版本打开对应设置页；空实现返回不支持。`internal/service/trackpad.go` 只暴露这个 Wails 方法，`main.go` 注册服务；前端生成绑定并不手改。只有 Windows 构建保留空实现且触摸板入口被能力过滤隐藏。

## 验证结果

- Go：`go test ./...`、`go test -race ./internal/domain/trackpad ./internal/usecase/trackpad ./api`、`go vet ./...` 通过。领域校验、Unicode 分块、显示器裁剪、权限门禁、单控制器、占用拒绝、显式接管、显示器睡眠门控、按键释放、WS 帧校验、确认帧和关闭码都有自动化覆盖。
- 前端：`pnpm format`、`pnpm typecheck`、`pnpm test`（94 个用例）、`pnpm build` 通过。手势、惯性、设置、帧解析和连接状态机有纯逻辑单测。
- 构建：`wails3 build GOOS=windows GOARCH=amd64` 通过，`wails3 package` 生成 `bin/unfurl.app`；macOS 最低版本为 26.0，Go 工具链链接目标与产物一致，不再有版本不一致的链接警告。
- 实机：在带 MCP 的 dev 构建里点击侧栏「触摸板」直接进入触控面，页面只建立一条 WS 连接；设置、键盘、滑动、轻点和惯性命令的界面通路通过页面内假 WS 检查；未授权提示、授权成功和前往触摸板链接通过模拟 check 响应验证。另外确认了顶部悬浮控制条、全屏页四边 `p-2` 内边距和紧凑密度下的开关尺寸。
- 全屏：在 Wails 实机里点击全屏按钮进入原生窗口全屏，触摸板固定覆盖侧栏和顶栏；点击退出按钮、以及从窗口退出原生全屏，页内状态都能同步恢复。浏览器 HTML 全屏路径没有在本机真浏览器里单独验证。
- 荧光：在 Wails 实机里确认 GlowCursor 画布已挂载、WebGL2 和 `EXT_color_buffer_float` 可用；合成窗口指针事件后，画布读取到粉色的非零像素。触控面中心命中测试仍是触控面，画布和包装层都没有拦截 Pointer Events。多指改造后用两个 `pointerId` 同时移动，左右两个采样区域都从全 0 变为有荧光，确认每根手指各自留下拖尾。浏览器端的 medium 画质没有单独验证。
- 捏合缩放：手势用例覆盖双指张开、捏合、连续缩放、两指同向不同速不误判、垂直于初始连线张开、单指主导滚动兜底、按下停顿后捏合和滚动后不切换；Go 用例覆盖 `zoom` 帧字段校验、小数累计和输入注入调用。当前机器的系统“使用滚动手势与修饰键来缩放”已开启，修饰键是 Control。实机验证过：向运行中的应用发送 `zoom` 命令后 `UAZoomEnabled` 变为 true、缩放倍率升高，反向命令可恢复到 false；前端用合成双指事件确认会发出 zoom 帧。
- 缩放后鼠标移动：在系统缩放开启时通过运行中的应用 WS 连续发送 6 次 `move dx=20`，光标每次准确增加 20，静置 1 秒不回漂；鼠标事件改从 session tap 投递后修复。
- 缩放后视口跟随：在 2x 缩放下从视口中心向右侧移出 676pt，视口中心从 1152,648 移到 1260,648，光标落在目标 1828,648 并位于视口内；后续 50pt 回移正常，退出缩放后状态复原。
- 控制占用与接管：已有控制器时，普通 WS 连接收到 4005 被拒绝，旧连接保持；带 `takeover=1` 的连接立即替换当前控制器，旧连接收到 4003。前端连接用例覆盖占用状态停止自动重连、点击「接管控制」才带 `takeover=1`、接管后自动重连不带参数。
- 占用提示：页面内用模拟 WebSocket 模拟普通连接收到 4005 后，触控面显示「触摸板正在被其他设备控制」、提示「接管后，对方的控制会立即断开。」和「接管控制」按钮；点击后新连接地址带 `takeover=1`，状态回到已连接。
- 键盘面板：退格、回车两颗功能键等宽并排，发送按钮独占一行；页面内用模拟 WebSocket 验证点击退格发送 `{"type":"key","key":"backspace"}`，收到 `keyed` 后显示「已退格」。
- 坏帧处理：不支持的键、无法解析的 JSON、带输入字段的 ping 和二进制帧都只收到 `trackpad_bad_message`；随后有效 ping 仍收到 `pong`，有效按键仍收到 `keyed`，连接未关闭。前端收到该错误帧时拒绝当前待确认请求、保持 open，并可继续发送。
- 错误提示：服务端拒绝消息时，触控面通过 top-center error toast 显示服务端消息和「这条消息已忽略，连接保持。」；提示显示期间连接状态仍为已连接，之后仍可继续发送。
- 屏幕睡眠：Go 用例覆盖全部在线显示器判定、首批唤醒输入丢弃、输入停顿后恢复、每秒最多重试一次、再次睡眠、显示器状态读取失败和唤醒失败；API 用例确认睡眠时回 `awake`、不注入并保持连接。前端用例覆盖 `awake` 通知订阅者、拒绝待确认请求并保持连接；页面内用模拟 WebSocket 验证文字发送后收到 `awake` 时草稿保留、提示「已唤醒屏幕，请再点一次发送」、连接保持，唤醒后的剩余触摸事件不再发送。
- 标题栏双击：连续两次轻点（`Click` 间隔 80ms）触发 Wails 的标题栏双击并最大化窗口；单次和双击都不再产生 AppKit 的 “Window move completed without beginning” 警告。
- 未单独完成：真实显示器睡眠后的远程唤醒、真实未授权实例上点击 Wails「前往授权」打开系统设置、在系统设置里授权后再点「我已授权」、真实跨 App 输入、多显示器实机注入和退出释放。这些路径分别由平台代码、协议测试、替身注入器测试覆盖，需要在真实环境下补一次手工确认。

## 方案取舍

选内部工具页而不做独立的 `pad.html`：和同频一致，复用侧栏、命令面板、请求和 Wails 入口，也不必维护第二个前端入口。

选整套 CoreGraphics 而不引 RobotGo：RobotGo 仍需要 CoreGraphics 补移动/拖拽/边界，macOS 27 的拖拽问题已有专门修复；显示器睡眠门控和远程唤醒参考 macpad（MIT），许可声明见 `internal/usecase/trackpad/MACPAD_LICENSE.md`。代价是平台文件里要自己维护一段 C/cgo 事件封装。

不加令牌是明确取舍：二维码和配对链接都去掉了；只保留 Origin 校验作为浏览器跨站防线。这个工具不应暴露到公网。
