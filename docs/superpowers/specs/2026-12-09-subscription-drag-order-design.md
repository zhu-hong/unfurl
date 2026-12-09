# 暴风资源订阅：卡片拖动排序

日期：2026-12-09
状态：已实施（2026-12-09，commit `5f4df02`）
关联：`docs/superpowers/specs/2026-12-05-fengbao-subscription-design.md`（订阅功能本体）、`docs/superpowers/specs/2026-12-05-api-response-protocol-design.md`（接口协议）

## 为什么

订阅列表原来的顺序是每次读取时按 `CreatedAt` 倒序算出来的，文件里只保存新增顺序。订阅一多，常用的剧排不到前面。要让自己决定卡片顺序，并且这个顺序留得住。

## 最终行为

- 整张卡片都是拖动区域，不加手柄，也没有新增按钮；标题链接和下载、复制、播放、删除按钮照常可点。
- 鼠标移动超过 8px 才进入拖动；触屏按住 250ms 才进入拖动，快速上下滑动仍然滚动列表。
- 键盘：卡片本身可聚焦，空格拿起、方向键移动、空格放下、Esc 取消；焦点在卡片内的按钮或链接上时，空格/回车交给控件本身，不会拿起卡片。
- 拖动结束后的 250ms 内会吞掉一次点击，防止从标题起手拖时触发链接跳转；普通点击不受影响。
- 顺序写进 `subscriptions.json`，重启、Wails 窗口、浏览器、局域网设备一致。新订阅仍排最前，刷新订阅不改变位置。
- 保存失败时先恢复本地旧顺序，再重新拉取服务端顺序；提示「订阅顺序已变化，请刷新后重试」。

## 存储

- `subscriptions.json` 的 `fileVersion` 是 2，`subscriptions` 数组的顺序就是显示顺序。
- `List()` 不再排序；`Put()` 已存在则原位替换、新订阅插到最前；`Delete()` 保持其余元素的相对顺序。
- 读取 version 0 或 1 的文件时，按 `CreatedAt` 倒序排一次再进内存，等价于升级前的显示顺序；第一次写入时保存成 version 2。version 2 不再排序。
- `Store.Reorder(ids)` 要求 ids 是当前全部订阅 id 的一个排列；数量、重复、未知 id 任一不符都返回 `ErrBadOrder`，不写文件、不改内存。

## 接口

```
PUT /api/bf/subscriptions/order   {"ids":["sub_a","sub_b"]}
```

- 成功 204，无 body。
- body 不是合法 JSON 对象，或 ids 与现有订阅不一致：400 `bad_request`，后者 message 是「订阅顺序已变化，请刷新后重试」。
- `Access-Control-Allow-Methods` 包含 `PUT`，否则 Wails 窗口和浏览器里的排序请求会在 CORS 预检被拦下。
- 前端通过 `reorderSubscriptions(ids)` 调用；成功不重新拉取，失败回滚并 revalidate。

## 限制与取舍

- version 1 文件在第一次写入之前不会主动升级；读取时临时按创建时间倒序计算，行为与升级前一致。
- 降级回旧版本程序会报「不支持的文件版本」；旧程序 fail closed，不会覆盖文件。
- 多台设备同时排序时，后提交的保存可能因为 ids 对不上而失败，需要刷新后重试，不做自动合并。
- 整卡拖动的代价：按住按钮或链接移动超过 8px 会被当成拖动，点击目标周围没有缓冲带。这是不新增手柄换来的。
- 实现用 dnd-kit（core 6.3.1 / sortable 10.0.0 / utilities 3.2.2 / modifiers 9.0.0）。
- 没有新增前端单元测试：仓库没有前端测试基建，交互用真实浏览器输入验证。

## 验证

- `go test ./...` 全绿；`pnpm typecheck`、`pnpm format`、`pnpm build` 通过；`wails3 package` 和 Windows 构建通过。
- 真实浏览器验证过：拖动排序并落盘、从标题拖动不跳转、键盘在嵌套按钮上不被吞、排序失败回滚、重启顺序保留、空列表和单卡正常。
- 已知遗留：macOS 构建有一条链接器警告（Go 1.27.4 的工具链对象按 macOS 13.0 构建，项目部署目标是 12.0），与本次功能无关。

## 实现位置

- `frontend/src/tools/bf-subscriptions/`：拖动交互、接口封装
- `internal/repo/subscriptions/store.go`：顺序持久化与旧文件迁移
- `api/subscriptions.go`：排序端点
