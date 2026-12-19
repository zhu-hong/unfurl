# 局域网聊天：传输层设计

状态：已实施（2026-12-09）

2026-12-13 更新：聊天页已接上（见 `2026-12-13-chat-ui-design.md`）。客户端消息改为写入 store、本次运行保留最近 200 条，连接模块不再保留订阅器；传输层和协议未变。

2026-12-18 更新：WebSocket 路径统一为 `/api/chat/ws`，与触摸板端点保持同一风格。

2026-12-19 更新：`members` 帧去掉 `notice` 字段，加入、离开和改名只广播成员快照；聊天时间线不再追加「加入了聊天 / 离开了聊天」系统提示。

## 意图

给 Unfurl 加一个局域网文本消息的传输层：同一网段的设备连 `ws://<本机IP>:12138/api/chat/ws`，进同一个房间互发文本。这一版做后端、前端连接模块和右下角连接状态点，聊天页面以后再接。

## 目标

- 后端提供完整可用的单房间 WS 端点，多人连上能实时收发文本，能看到成员上下线。
- 前端提供一个不渲染任何东西的连接模块：建连、断线重连、收发回调、状态回调。
- 后端把 `coder/websocket` 提为直接依赖；前端只新增 `nanoid`，因为局域网 `http://` 不是安全上下文，`crypto.randomUUID` 不存在。
- 消息收到就广播，不留任何副本：不落盘、不缓存、不回放。重启、重连、断线期间的消息都看不到。

## 非目标

- 不做聊天页面、输入框、消息气泡，也不注册工具入口。成员只出现在右下角状态点的面板里，不做完整成员页。`frontend/src/tools/` 和 `registry.ts` 不动。
- 不改 `$toolId.tsx` 的容器，不给 `Tool` 加布局字段。壳层和侧边栏对所有访客照旧。
- 连接在应用入口建立，所以每个打开的页面都是一个成员、占一个名额；没有退出入口（要断只能关页面）。
- 不支持多房间、私聊、历史消息、图片/文件、已读回执、设备发现（mDNS）。
- 不做账号体系。身份是前端生成的 ID，昵称只是显示名，同网段任何人都能进。

## 约束

- 复用现有 `:12138` 服务与 gin 路由。`http.Server` 只有 `ReadHeaderTimeout`，不要加 `ReadTimeout`/`WriteTimeout`，否则 WS 长连接会被掐断。
- WS 不走 CORS，`api/cors.go` 对握手无效；Origin 校验由 `coder/websocket` 的 `Accept` 自己做。
- 新增 `/api` 路由必须登记进 `api/protocol_test.go` 的 `apiEndpoints`。
- 连接来自 `http.Server` hijack，`Shutdown` 不会关闭它们，退出时必须显式关闭 Hub。
- gin 的 `recoveryMiddleware` 在连接升级后写不出 500，WS handler 内部要自己 recover。
- 前端没有测试框架，连接模块只能靠 `pnpm typecheck` 和手写调试脚本验证。

## 选型

`coder/websocket` v1.8.15（Wails 间接引入，已升为直接依赖）加自写 Hub。它 context 驱动、`Accept` 直接收 `c.Writer`、自带 ping/pong 和 `SetReadLimit`，Hub 约 150 行。gorilla/websocket 已过维护期、无 context、并发写要自己管；melody、centrifugo 这类现成框架对单房间文本消息只会增加依赖。消息用 JSON text frame，二进制编码在这个场景没有收益。

## 实现决定

### 传输

- 端点：`GET /api/chat/ws?id=<ID>&name=<昵称>`，挂在 `api/ws.go`，由 `registerChatRoutes` 注册。
- `id` 是身份，由前端生成并缓存：`8..64` 位，只允许字母、数字和 `-`，不合法返回 400。服务端不生成、不替换，身份只认前端给的这个值。
- `name` 是显示名：`1..24` 个字符（按 rune 计），首尾空白裁掉后为空则拒绝。
- `Accept` 用 `InsecureSkipVerify: true`。原因：Wails 窗口的 origin 与请求 Host 不同源（macOS 是 `wails://`，Windows 是 `http://wails.localhost`），白名单会在版本或平台变化时静默 403；现有 CORS 已是 `*`，信任模型没变。注释里写明这个取舍。
- 读上限 `8 KiB`，文本上限 `2000` rune，超长的连接由库以 `StatusMessageTooBig` 断开。
- 心跳：每条连接一个 goroutine，每 30s `conn.Ping(ctx)`，超时 5s；失败立即 `Leave` 并关闭连接。
- 握手阶段的失败用现有协议信封：没有 `Upgrade` 头或名字非法返回 400 `CodeBadRequest`。满员不在握手阶段拒绝——浏览器的 WebSocket API 拿不到握手响应的状态码，400 和 503 在页面里都只是 `error` 加 `close 1006`。所以先 `Accept`，再发一条 `chat_full` 错误帧并 `Close(4001)`，前端才能把「满员」和「网络断了」分开。

### 消息协议

服务端 → 客户端：

```json
{"type":"welcome","self":{"id":"a1b2","name":"张三"},"members":[{"id":"a1b2","name":"张三"}]}
{"type":"members","members":[...]}
{"type":"message","kind":"text","id":"...","from":{"id":"a1b2","name":"张三"},"text":"你好","ts":1765300000000}
{"type":"message","kind":"file","id":"...","from":{"id":"a1b2","name":"张三"},"file":{"name":"截图.png","size":184320,"mime":"image/png","url":"http://192.168.1.10:12138/files/abc"},"ts":1765300000000}
{"type":"pong"}
{"type":"error","code":"chat_full","message":"房间已满"}
```

客户端 → 服务端三种：

```json
{"type":"message","kind":"text","text":"你好"}
{"type":"ping"}
{"type":"rename","name":"新名"}
```

`kind` 是消息类型：下行有 `text` 和 `file`，上行只接受 `text`，其他值回 `chat_bad_message`。

`rename` 只改现有连接的显示名：服务端校验 1–24 字，更新 Hub 里这条连接的名字并广播新的成员表；不重连、不新建连接。改完之后这条连接发出的消息和成员表都用新名字。已被顶替的旧连接改名无效。

文件消息只由服务端产生，形状是 `{"kind":"file","file":{"name","size","mime","url"}}`：`name` 是原始文件名，`size` 是字节数，`mime` 是上传时的类型，`url` 是下载地址。文件上传协议还没设计，这一版只定消息形状和这四个字段，字段约束随上传方案一起定。

`id`、`from`、`ts` 一律由服务端生成，不信任客户端。`ts` 是 `UnixMilli`。

### Hub

`internal/usecase/chat.Hub`：

- `map[string]*peer` 加 `sync.Mutex`，`Join`、`Leave`、`Broadcast`、`Members`、`Close`。
- 身份是 ID，不是连接，也不是昵称。同一个 ID 重连时顶替旧连接：旧连接收到 `Close(4002, "replaced")`，成员表里始终只有一条，消息里的 `from.id` 也不变。
- Hub 只记 `id → (Conn, 名称)`，`Conn` 是 `Send`/`Close` 两个方法的接口。每条连接的发送队列（cap 32）、写 goroutine 和 5s 写超时都在 `api` 层的 `wsConn` 里，Hub 不 import 任何 WS 库。
- 广播持锁复制成员快照，对每个成员做非阻塞发送；队列满说明对方卡住，直接断开并移出，不阻塞其他人，关闭码用标准码 `1008`。消息本身不存副本，广播完就丢。
- 读循环跑在 handler goroutine 里，读出错就 `Leave` 并关闭连接。
- 昵称只用于显示，后端原样广播，不去重、不加后缀。昵称可以重复，区分靠 ID；改昵称走 `rename` 帧，不重连。
- 连接数上限 20，按 `id` 计。局域网小工具，上限是防误连，不是防攻击。
- 心跳失败立即 `Leave` 并关闭连接，不留要等三十多秒才消失的幽灵成员。

### 与现有分层

- `internal/domain/chat`：`Member` 和 ID、昵称的校验规则，无 IO、无框架引用。帧类型（DTO）留在 `api` 层。
- `internal/usecase/chat`：Hub 和 `Conn` 接口，只依赖 domain；它把 `Member`、`ValidID`、`ValidName` 重新导出，`api` 只 import 这一个包。
- `api/ws.go`：升级、参数解析、JSON 编解码、错误码映射。`api.Deps` 增加 `Chat *chat.Hub`。
- `main.go`：创建 Hub，传给 `api.NewRouter`，`shutdownHTTP` 里先 `hub.Close()`，留 100ms 让关闭帧发出，再 `httpServer.Shutdown`。

### 前端连接模块

两个文件，都不依赖 React、不渲染任何东西：

- `frontend/src/lib/chat.ts`：`createChat` 工厂，一条连接的全部状态机。
- `frontend/src/lib/chat-session.ts`：应用级单例，`startChat()` 在 `main.tsx` 启动时调用一次，和当前路由无关；对外提供 `subscribeChatMessages`、`sendChatMessage`、`startChat`、`restartChat`、`stopChat`。
- `frontend/src/lib/chat-store.ts`：zustand store，保存 `state`、`error`、`members` 和 `entries`，状态点和聊天页共读这一份。
- `frontend/src/components/layout/chat-status.tsx`：右下角状态点，挂在 `AppShell` 里。

```ts
export type ChatState = 'connecting' | 'open' | 'reconnecting' | 'closed'
export type ChatMember = { id: string; name: string }
export type ChatFile = { name: string; size: number; mime: string; url: string }
export type ChatMessage =
  | { id: string; from: ChatMember; ts: number; kind: 'text'; text: string }
  | { id: string; from: ChatMember; ts: number; kind: 'file'; file: ChatFile }
export type ChatError = { code: string; message: string }

export function createChat(options: {
  name: string
  onMessage: (message: ChatMessage) => void
  onMembers: (members: ChatMember[]) => void
  onState: (state: ChatState, error?: ChatError) => void
}): { send: (text: string) => boolean; rename: (name: string) => void; close: () => void }
```

- URL：`API_BASE.replace(/^http/, 'ws')`，拼 `/api/chat/ws`，`id` 和 `name` 都 `encodeURIComponent`。`API_BASE` 已经区分 Wails 回环与浏览器 `location.origin`，不要另写。
- `id` 用 `nanoid` 的自定义字母表生成 12 位小写字母数字，存在 `localStorage` 的 `user:id`，跨会话稳定。不用 `crypto.randomUUID()`：局域网用 `http://<IP>:12138` 打开时不是安全上下文，那个 API 不存在。
- 默认昵称 `设备-` 加 ID 前 4 位，存在 `user:name`；昵称在设置里改，`rename` 帧只改显示名，ID 不变。
- `rename(name)`：更新本地记录，连接打开时发 `rename` 帧；没连上只改本地，下次建连用新名字。
- 重连：1s 起，翻倍，封顶 10s，不设次数上限，一直试到成功；只有收到 `chat_full` 错误帧或关闭码 `4002`（同一身份在别处连上）才停止并把状态置为 `closed`，由调用方决定是否重试。非 `chat_full` 的错误帧只更新错误，不改连接状态——服务端回完错误帧不会断连。
- 心跳：每 15s 发一条 `{"type":"ping"}`；超过 30s 没有收到任何帧就主动 `close()`，交给重连逻辑。服务端的 30s WS ping 浏览器会自动回 pong，JS 看不到，所以应用层心跳单独存在。
- 错误不弹 toast：连接异常全部经 `onState` 交给调用方，预期的底层异常（存储不可写、帧解析失败、发送失败）用 `console.warn` 带原始错误记录，模块本身不带交互。
- 组件卸载式关闭：`close()` 主动断开、取消重连定时器、状态置 `closed`，不再重连。

### 右下角状态点

固定右下角 `fixed right-3 bottom-3`，只渲染一个 `size-2` 的圆点，不写任何文字：

- 已连接：绿色（`--status-online`）。
- 连接中：灰色（`--muted-foreground`）。
- 重连中：警告色（`--status-warning`），整个退避重试期间保持这个颜色，不会在连接中/重连中之间闪。
- 已断开：危险色（`--destructive`）。

点击圆点打开 Popover：状态文案、「其余成员」和人数、错误原因，以及 `closed` 时的「重新连接」按钮。自己不出现在列表里，状态行也不显示自己的昵称。不弹 toast，状态变化只体现在颜色上。

### 不在这一版做

- 聊天页面、消息气泡和输入框。
- 完整成员页；成员只出现在状态点面板里。
- 局域网 IP 清单展示、消息持久化。
- 非回环访问时隐藏侧边栏或其他工具——那是另一份需求，和聊天无关。

## 协议文档

`/api/chat/ws` 成功时是 101，既不是 2xx 也不是错误信封，是现有响应协议里的第三类响应。在 `docs/superpowers/specs/2026-12-05-api-response-protocol-design.md` 加一小节「WebSocket 升级例外」，并在 `AGENTS.md` 的响应协议段落补一句，免得以后有人把 101 当成违规改掉。

## 测试

- `internal/usecase/chat`：两个客户端加入后广播都能收到；`Leave` 后 `members` 不再包含；慢消费者被移出且不影响其他人；`Close` 后所有连接被关；同一 ID 重连顶替旧连接；收到消息后不保留任何副本，断开重连拿不到旧消息。
- `api/ws_test.go`：`httptest.NewServer` + `websocket.Dial` 走真实握手，断言收到 `welcome`、发一条文字消息后双方都收到且 `kind == "text"`、缺 `kind`、未知 `kind`、空文本、超长文本、客户端发 `kind=file` 都回 `chat_bad_message` 且连接不断、`ping` 收到 `pong`、加入后成员表更新、一方断开后另一方收到更新后的成员表、成员帧不含 `notice`、无 `Upgrade` 头返回 400 信封、姓名非法返回 400。
- 满员：连满 20 个后第 21 个收到 `chat_full` 帧和 4001 close，前 20 个不受影响。
- `api/protocol_test.go`：`apiProbe` 增加 `want: "upgrade"`，通用循环跳过它，用真 server 断言 101。满员不产生 HTTP 错误码，`protocolCodes` 不新增。
- 前端：`pnpm typecheck`、`pnpm format`。连接模块由右下角状态点驱动，另用 `wscat` 或临时脚本按同样的 URL 和消息格式验证，验证完删掉脚本。

## 验收

- 两个终端用 wscat 连 `ws://127.0.0.1:12138/api/chat/ws?id=<uuid>&name=a`，互发消息两边都收到，成员列表变化正确。
- 同一 ID 再开一个连接，旧连接收到 4002 关闭，成员表仍是一条。
- 服务退出时所有客户端收到正常关闭，不是 TCP 直接断。
- 现有工具的路由、接口、协议测试全部保持通过；前端 typecheck 和 format 通过。

## 这一版的边界

连接模块由右下角状态点驱动，能看到连接状态、成员和重连。聊天页面接入时 `createChat` 的签名和帧格式就是现成约定，后端不用动。
