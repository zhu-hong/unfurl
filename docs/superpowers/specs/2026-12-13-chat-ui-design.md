# 局域网聊天 UI：设计与实施边界

状态：已实施（2026-12-13）

## 意图

传输层已经能连 `/api/chat/ws` 收发文本，但没有可看的界面。这一版把消息接到 `同频` 工具页：同一网段的设备打开页面，收发文字；点右下角圆点看在线成员和连接状态。只做文字，不做文件。

## 目标

- 文字消息双向收发，自己的消息右对齐，别人的消息带头像；发送人名称放在头像 tooltip。
- 聊天页不显示页头和在线行；连接圆点保持在右下角，和其他页面一致，点击后显示成员和连接状态。
- 连接中、重连中、已断开、协议错误都有就地反馈，断开时能给一个重新连接入口。
- 输入符合服务端约束：2000 字上限、空白不发、Enter 发送、Shift+Enter 换行、中文输入法组字期间不发送。
- 消息滚动跟随：贴底时自动跟到底，往上翻后出现「回到底部」。

## 非目标

- 文件消息、图片、语音。
- 消息落盘、历史回放、离线消息。
- 私聊、多房间、成员管理、改名 UI。
- 未读角标、系统通知、链接预览、消息搜索。
- 新的视觉系统：颜色、字号、间距全部复用现有 token。

## 约束

- 后端不改。协议、帧格式、`createChat` 的签名保持 2026-12-09 的设计。
- 聊天行、气泡、时间分隔、空态用 shadcn 的 `Message`、`Bubble`、`Marker`、`Empty`；输入用 `Textarea` 和 `Button`；头像用 `UserAvatar`。不手写气泡、分隔线和空态。
- 颜色只用 `index.css` 的语义变量；尺寸和字号用 spacing、text-*，跟随 `html[data-density]`。
- 界面不写介绍性文字；只有状态、错误、空态和输入提示。
- 只用文字和现有图标，不引入新依赖。

## 方案

做成 `/tools/chat` 工具页，工具页新增 `layout: 'fill'` 和 `hideHeader`：聊天页去掉顶部图标和标题，内容区占满剩余高度，聊天自己管滚动。

不选另外两条路：

- 右下角状态点展开浮层：手机上高度不够，且会和状态点本身抢位置；侧栏入口和「同频」这个名字也用不上。
- 独立全屏路由：要复制壳层、侧栏和命令面板，和现有工具的组织方式不一致。

组件：`Message`、`Bubble`、`Marker`、`Empty` 用 shadcn registry 装入。`MessageScroller` 会额外引入 `@shadcn/react` 并覆盖项目里的 `button.tsx`，这一版不装，滚动容器由页面自己管（贴底、回到底部、Activity 复显都在 `chat-page.tsx`）。

## 交互

### 消息来源与生命周期

- `chat-store` 增加 `entries`，由 `chat-session` 在收到帧时追加，保留最近 200 条；消息和系统提示共用这条时间线。
- 生命周期是本次运行：切工具页不丢，刷新或退出就空。不落盘。
- 原因：`$toolId` 用 `Activity` 隐藏页面，隐藏时 effect 会暂停。如果由页面自己订阅，切到别的工具时收到的消息会漏掉。
- 服务端会把消息广播回发送者，所以不做本地乐观插入；气泡等回显，`id`、`ts` 都用服务端的。
- 文件帧进入 store 但不渲染：列表只取 `kind === 'text'`。

### 分组与时间

- 同一发送者、相邻消息间隔小于 5 分钟合为一组。
- 每条分组前的第一条消息显示时间分隔；首条总是显示。
- 时间分隔在当天显示 `HH:mm`，跨天显示 `M月D日 HH:mm`。
- 别人只显示 24px 头像，发送人名称放在头像 hover 的 tooltip 里，不再显示名字行；头像跟在每组最后一条气泡旁，以最后一条气泡底边为基准上移 6px（`-translate-y-1.5`，跟随密度）。
- 自己的组不显示头像和名字，靠右对齐和主色区分。
- `members` 帧带 `notice` 时，作为独立系统条目追加，不套气泡；用 `Marker` 默认样式居中显示 `text-xs` 小字。
- 系统提示会打断同一发送者的气泡分组，自身不带时间分隔；文案沿用服务端的「X 加入了聊天 / X 离开了聊天」。
- 自己的上线不播报，避免每次打开应用都多一行；别人的加入/离开照常。

### 滚动

- 距底部小于 48px 视为贴底；贴底时新消息追加后自动滚到底。
- 用户往上翻后不再抢滚动，底部右下角出现「回到底部」按钮。
- 页面被 `Activity` 隐藏再显示时，贴底的回到底部；用户自己翻上去的恢复到原来的 `scrollTop`。Chromium 会在 `display: none` 期间把滚动偏移归零，所以滚动位置单独记在 ref 里，复显时先按 ref 放回去，`ResizeObserver` 只负责尺寸变化后的兜底。

### 输入

- 输入框是单独的 `Textarea`，发送按钮是独立的方形 `Button`：同一行、间距 8px，各自有边框和聚焦 ring。不用把按钮包在输入框边界里的 InputGroup。
- 输入框 `min-h-10 max-h-40`，随内容自动长高，超过最大高度在框内滚动；发送按钮固定 `h-10`，用 `items-end` 贴住输入框底部。单行时两者同高，多行时按钮留在底部。
- Enter 发送，Shift+Enter 换行；触屏设备（`pointer: coarse`）Enter 换行，用按钮发送。
- `compositionstart`/`compositionend` 期间不触发发送，避免中文候选词被当成提交。WebKit 会先派发 `compositionend` 再派发 Enter 的 `keydown`，此时 `isComposing` 已经归 false，所以还要看 `keyCode === 229` 和 `compositionend` 后 50ms 内的时间窗。
- 超过 1800 字显示 `当前字数 / 2000`，超过 2000 字禁用发送并标红。
- 连接未打开时输入框和发送按钮都禁用，已输入的草稿不清空。
- 发送成功清空输入；发送失败（例如刚好断线）保留草稿，等状态行反馈。

### 连接状态

输入区上方固定一行状态：

- `connecting`：转圈 + 「连接中…」
- `reconnecting`：转圈 + 「重连中…」
- `closed`：红色错误原因 + 「重新连接」按钮；没有错误时显示「已断开」
- `open` + 协议错误：红色错误原因，不改连接状态
- 正常已连接且没有错误：留空，保持行高稳定

### 页面顶部与状态点

- 聊天页不显示页头（图标 + 标题）和在线行。
- 圆点在所有页面统一放在右下角，点击后向上弹出面板，显示连接状态、其余成员和重连入口；聊天页不做位置或方向上的特殊处理。
- 重连中圆点本体做 2s 透明度脉冲（`animate-pulse` 1→0.5），外圈同时用 `animate-ping` 扩散，退避重试期间持续；系统开启减少动态效果时关闭。

### 空态

- 已连接且没有消息时，显示 `MessagesSquare` 图标、「还没有消息」和「说第一句」按钮。
- 按钮点击后聚焦底部输入框；不写解释性文案。

## 视觉

- 自己的消息用 `Bubble variant="default"`（主色），别人的用 `variant="muted"`；圆角和换行由 Bubble 自带，内边距收紧到 `px-2 py-1`。
- 时间分隔用 `Marker variant="separator"`；空态用 `Empty`，带图标、标题和动作，不手写空白块。
- 时间、计数：`text-xs text-muted-foreground`；错误：`text-destructive`。
- 整页只有自己的气泡和发送按钮用强调色，其余靠边框和静音色；不铺卡片、不加阴影。
- 输入框是唯一带边框的容器，聚焦时才有 ring；发送按钮是独立的 `h-10` 实心方块，单行时和输入框同高，多行时贴住输入框底部。

## 文件

- `frontend/src/tools/registry.ts`：登记 `chat` / `同频` / `近场` / `MessagesSquare` / `fill` / `hideHeader`。
- `frontend/src/tools/chat/index.ts`：默认导出页面。
- `frontend/src/tools/chat/chat-page.tsx`：页面结构、时间线、store 读取、滚动和空态。
- `frontend/src/tools/chat/message-list.tsx`：分组、气泡、时间分隔、系统提示。
- `frontend/src/tools/chat/composer.tsx`：输入、发送、状态行、字数。
- `frontend/src/tools/chat/messages.ts`：时间线、分组、时间、字数的纯函数；`messages.test.ts` 是单测。
- `frontend/src/lib/chat-buffer.ts`：消息和系统提示截断；`chat-buffer.test.ts` 是单测。
- `frontend/src/routes/tools/$toolId.tsx`：`fill` 布局和隐藏页头的分支。
- `frontend/src/lib/chat-store.ts`：`entries`、`appendMessage` 和 `appendNotice`。
- `frontend/src/lib/chat-session.ts`：把消息和系统提示写入 store；自己的上线提示不播报。
- `frontend/src/lib/chat.ts`：导出 `CHAT_TEXT_LIMIT`。
- `frontend/src/components/ui/message.tsx`、`bubble.tsx`、`marker.tsx`、`empty.tsx`：shadcn 组件，由 registry 装入。

## 验收

- 两个客户端（Wails 窗口 + 浏览器或其他 WS 客户端）互发文字，双方都能看到，发送者只看到一条。
- 聊天页不显示页头和在线行；点击右下角圆点能弹出成员和连接状态面板。
- 空态显示图标、「还没有消息」和「说第一句」；点击按钮后输入框获得焦点。
- 断线或同一身份被顶替后状态行出现错误和「重新连接」，点击后恢复。
- 切到别的工具页，另一客户端发消息，切回来能看到，并停在底部。
- 成员加入/离开时，列表出现一行居中小字，不是气泡。
- 2000 字边界：1999 字可发，2001 字禁用；中文输入法选词按 Enter 不误发。
- 375px 宽度下输入区可用，无横向溢出；圆点在右下角，和其他页面一致。
- `pnpm typecheck`、`pnpm test`、`pnpm format`、`pnpm build` 全部通过，无 warning。

## 验证结果

`pnpm typecheck`、`pnpm test`（43 个用例）、`pnpm format`、`pnpm build` 通过。Wails 窗口 + Node WS 客户端手动过双向收发、成员加入/离开系统小字、断线/顶号重连、切页后消息保留与滚动位置、IME、2000 字限制、375px 布局、圆点面板、头像 tooltip、明暗主题。

未验证：Windows 实机；真实网络闪断（用同一身份顶替覆盖了 `closed` 状态和重连路径）。

## 与既有设计的关系

传输层仍按 `2026-12-09-chat-design.md`：单房间、广播、不落盘、服务端生成 `id`/`ts`。这次只改客户端的消息去向（从「只转发给订阅者」改为「写入本次运行的 store」），以及聊天页的呈现。
