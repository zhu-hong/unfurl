# 局域网聊天：传输层设计

状态：已实施（2026-12-09）

## 意图

给 Unfurl 加一个局域网文本消息的传输层：同一网段的设备连 `ws://<本机IP>:12138/api/ws`，进同一个房间互发文本。这一版只做后端和前端一个无 UI 的连接模块，聊天页面以后再接。

## 目标

- 后端提供完整可用的单房间 WS 端点，多人连上能实时收发文本，能看到成员上下线。
- 前端提供一个不渲染任何东西的连接模块：建连、断线重连、收发回调、状态回调。
- 后端把 `coder/websocket` 提为直接依赖；前端只新增 `nanoid`，因为局域网 `http://` 不是安全上下文，`crypto.randomUUID` 不存在。
- 消息收到就广播，不留任何副本：不落盘、不缓存、不回放。重启、重连、断线期间的消息都看不到。

## 非目标

- 不做聊天页面、成员列表、输入框、消息气泡，也不注册工具入口。`frontend/src/tools/` 和 `registry.ts` 不动。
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

- 端点：`GET /api/ws?id=<ID>&name=<昵称>`，挂在 `api/ws.go`，由 `registerChatRoutes` 注册。
- `id` 是身份，由前端生成并缓存：`8..64` 位，只允许字母、数字和 `-`，不合法返回 400。服务端不生成、不替换，身份只认前端给的这个值。
- `name` 是显示名：`1..24` 个字符（按 rune 计），首尾空白裁掉后为空则拒绝。
- `Accept` 用 `InsecureSkipVerify: true`。原因：Wails 窗口 origin 是 `wails://`，与 Host `127.0.0.1:12138` 不一致，白名单会在 Wails 版本变化时静默 403；现有 CORS 已是 `*`，信任模型没变。注释里写明这个取舍。
- 读上限 `8 KiB`，文本上限 `2000` rune，超长的连接由库以 `StatusMessageTooBig` 断开。
- 心跳：每条连接一个 goroutine，每 30s `conn.Ping(ctx)`，超时 5s；失败立即 `Leave` 并关闭连接。
- 握手阶段的失败用现有协议信封：没有 `Upgrade` 头或名字非法返回 400 `CodeBadRequest`。满员不在握手阶段拒绝——浏览器的 WebSocket API 拿不到握手响应的状态码，400 和 503 在页面里都只是 `error` 加 `close 1006`。所以先 `Accept`，再发一条 `chat_full` 错误帧并 `Close(4001)`，前端才能把「满员」和「网络断了」分开。

### 消息协议

服务端 → 客户端：

```json
{"type":"welcome","self":{"id":"a1b2","name":"张三"},"members":[{"id":"a1b2","name":"张三"}]}
{"type":"members","members":[...],"notice":"李四 加入了聊天"}
{"type":"message","kind":"text","id":"...","from":{"id":"a1b2","name":"张三"},"text":"你好","ts":1765300000000}
{"type":"message","kind":"file","id":"...","from":{"id":"a1b2","name":"张三"},"file":{"name":"截图.png","size":184320,"mime":"image/png","url":"http://192.168.1.10:12138/files/abc"},"ts":1765300000000}
{"type":"pong"}
{"type":"error","code":"chat_full","message":"房间已满"}
```

客户端 → 服务端两种：

```json
{"type":"message","kind":"text","text":"你好"}
{"type":"ping"}
```

文件消息不由客户端直接发：客户端先把文件上传到 `POST /api/files`，服务端存好后自己广播一条 `kind=file` 的消息。

`kind` 是消息类型，目前只有 `text` 和 `file`，未知值回 `chat_bad_message`。文件消息只描述文件，不承载内容：服务端不下载、不存储、不检查 URL 可达性，`url` 由发送方保证。校验规则：`name` trim 后 1..255 rune，`size >= 0`，`mime` 不超过 100 字节，`url` 是不超过 2048 字节的绝对 `http(s)` 地址。

`id`、`from`、`ts` 一律由服务端生成，不信任客户端。`ts` 是 `UnixMilli`。

### Hub

`internal/usecase/chat.Hub`：

- `map[string]*peer` 加 `sync.Mutex`，`Join`、`Leave`、`Broadcast`、`Members`、`Close`。
- 身份是 ID，不是连接，也不是昵称。同一个 ID 重连时顶替旧连接：旧连接收到 `Close(4002, "replaced")`，成员表里始终只有一条，消息里的 `from.id` 也不变。
- Hub 只记 `id → (Conn, 名称)`，`Conn` 是 `Send`/`Close` 两个方法的接口。每条连接的发送队列（cap 32）、写 goroutine 和 5s 写超时都在 `api` 层的 `wsConn` 里，Hub 不 import 任何 WS 库。
- 广播持锁复制成员快照，对每个成员做非阻塞发送；队列满说明对方卡住，直接断开并移出，不阻塞其他人，关闭码用标准码 `1008`。消息本身不存副本，广播完就丢。
- 读循环跑在 handler goroutine 里，读出错就 `Leave` 并关闭连接。
- 昵称只用于显示，后端原样广播，不去重、不加后缀。昵称可以重复，区分靠 ID；要改昵称时用同一个 ID 重连，服务端顶替旧连接并广播新的成员表。
- 连接数上限 20，按 `id` 计。局域网小工具，上限是防误连，不是防攻击。
- 心跳失败立即 `Leave` 并关闭连接，不留要等三十多秒才消失的幽灵成员。

### 文件

- `POST /api/files?id=<ID>&name=<昵称>&filename=<文件名>`：body 是文件原始字节，`Content-Type` 是文件类型。上限 50 MiB，超出返回 413。服务端存进系统临时目录，生成 32 位十六进制 id。
- 上传成功后广播一条 `kind=file` 消息：`from` 用上传者的 id 和昵称，`url` 按请求主机拼成 `http://<host>/api/files/<id>`；接口本身返回同一份元信息，201。
- `GET /api/files/:id`：下载。`Content-Type` 用上传时的类型，`Content-Disposition` 带原文件名，找不到返回 404 信封。
- 文件只活到进程退出：`internal/repo/chatfiles` 启动时建 `os.MkdirTemp`，退出 `RemoveAll`。不写配置目录，不做持久化。
- 上传不要求上传者当前在房间里；`id` 和昵称只用于生成消息的 `from`。

### 与现有分层

- `internal/domain/chat`：`Member` 和 ID、昵称的校验规则，无 IO、无框架引用。帧类型（DTO）留在 `api` 层。
- `internal/usecase/chat`：Hub 和 `Conn` 接口，只依赖 domain；它把 `Member`、`ValidID`、`ValidName` 重新导出，`api` 只 import 这一个包。
- `internal/repo/chatfiles`：临时文件存储，启动建目录、退出删除，只在内存里维护 id → 元信息。
- `api/ws.go`：升级、参数解析、JSON 编解码、错误码映射。`api.Deps` 增加 `Chat *chat.Hub`。
- `main.go`：创建 Hub，传给 `api.NewRouter`，`shutdownHTTP` 里先 `hub.Close()`，留 100ms 让关闭帧发出，再 `httpServer.Shutdown`。

### 前端连接模块

两个文件，都不依赖 React、不渲染任何东西：

- `frontend/src/lib/chat.ts`：`createChat` 工厂，一条连接的全部状态机。
- `frontend/src/lib/chat-session.ts`：应用级单例，`startChat()` 在 `main.tsx` 启动时调用一次，和当前路由无关；对外提供 `subscribeChatMessages`、`sendChatMessage`、`startChat`、`restartChat`、`stopChat`。
- `frontend/src/lib/chat-store.ts`：zustand store，保存 `state`、`error`、`members`、`notice`，状态点和后续聊天页共读这一份。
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
  onMembers: (members: ChatMember[], notice?: string) => void
  onState: (state: ChatState, error?: ChatError) => void
}): { send: (text: string) => boolean; close: () => void }
```

- URL：`API_BASE.replace(/^http/, 'ws')`，拼 `/api/ws`，`id` 和 `name` 都 `encodeURIComponent`。`API_BASE` 已经区分 Wails 回环与浏览器 `location.origin`，不要另写。
- `id` 用 `nanoid` 的自定义字母表生成 12 位小写字母数字，存在 `localStorage` 的 `chat:id`，跨会话稳定。不用 `crypto.randomUUID()`：局域网用 `http://<IP>:12138` 打开时不是安全上下文，那个 API 不存在。
- 默认昵称 `设备-` 加 ID 前 4 位，存在 `chat:name`；以后 UI 改昵称覆盖同一个 key，再用同一 ID 重连。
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

点击圆点打开 Popover：状态文案、自己的昵称、成员列表（标出「你」）、错误原因，以及 `closed` 时的「重新连接」按钮。不弹 toast，状态变化只体现在颜色上。

### 不在这一版做

- 任何页面、入口、成员列表、消息展示。
- 局域网 IP 清单展示、昵称修改的界面、消息持久化。
- 非回环访问时隐藏侧边栏或其他工具——那是另一份需求，和聊天无关。

## 协议文档

`/api/ws` 成功时是 101，既不是 2xx 也不是错误信封，是现有响应协议里的第三类响应。在 `docs/superpowers/specs/2026-12-05-api-response-protocol-design.md` 加一小节「WebSocket 升级例外」，并在 `AGENTS.md` 的响应协议段落补一句，免得以后有人把 101 当成违规改掉。

## 测试

- `internal/usecase/chat`：两个客户端加入后广播都能收到；`Leave` 后 `members` 不再包含；慢消费者被移出且不影响其他人；`Close` 后所有连接被关；同一 ID 重连顶替旧连接；收到消息后不保留任何副本，断开重连拿不到旧消息。
- `internal/repo/chatfiles`：保存后能读回、`Get` 未知 id 返回 false、`Close` 删除目录并清空索引、`Put` 保留调用方给的 id。
- `api/files_test.go`：上传后 201 且广播到达 WebSocket 客户端、下载内容与 Content-Type 正确、缺参 400、未知 id 404。
- `api/ws_test.go`：`httptest.NewServer` + `websocket.Dial` 走真实握手，断言收到 `welcome`、发一条文字消息后双方都收到且 `kind == "text"`、发一条文件消息后双方都收到完整 `file` 元信息、缺 `kind`、未知 `kind`、缺 `url`、非 http(s) URL、空文件名、负 `size` 都回 `chat_bad_message` 且连接不断、`ping` 收到 `pong`、加入通知文案、一方断开后另一方收到含 `离开了聊天` 的成员帧、无 `Upgrade` 头返回 400 信封、姓名非法返回 400。
- 满员：连满 20 个后第 21 个收到 `chat_full` 帧和 4001 close，前 20 个不受影响。
- `api/protocol_test.go`：`apiProbe` 增加 `want: "upgrade"`，通用循环跳过它，用真 server 断言 101。满员不产生 HTTP 错误码，`protocolCodes` 不新增。
- 前端：`pnpm typecheck`、`pnpm format`。连接模块没有调用方，用 `wscat` 或临时脚本按同样的 URL 和消息格式验证，验证完删掉脚本。

## 验收

- 两个终端用 wscat 连 `ws://127.0.0.1:12138/api/ws?id=<uuid>&name=a`，互发消息两边都收到，成员列表变化正确。
- 同一 ID 再开一个连接，旧连接收到 4002 关闭，成员表仍是一条。
- 服务退出时所有客户端收到正常关闭，不是 TCP 直接断。
- 现有工具的路由、接口、协议测试全部保持通过；前端 typecheck 和 format 通过。

## 这一版的边界

连接模块还没有调用方，运行时没有可见效果，只有后端可用。接页面时 `createChat` 的签名和帧格式就是现成约定，后端不用动。
