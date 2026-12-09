# 暴风资源订阅：卡片拖动排序

日期：2026-12-09
状态：已确认
关联：`docs/superpowers/specs/2026-12-05-fengbao-subscription-design.md`（订阅功能本体）、`docs/superpowers/specs/2026-12-05-api-response-protocol-design.md`（接口协议）

## 为什么

订阅列表现在的顺序是算出来的：`internal/repo/subscriptions/store.go` 的 `List()` 每次按 `CreatedAt` 倒序返回，文件里只保存新增顺序。订阅一多，常用的剧排不到前面。用户要自己决定卡片顺序，并且这个顺序要留得住。

## 目标

- 直接按住卡片任意空白处就能拖动排序，不新增按钮；鼠标、触屏、键盘都能操作。
- 顺序持久化到 `subscriptions.json`，重启、换浏览器、局域网另一台设备打开都一致。
- 旧版订阅文件自动兼容，升级后用户看到的顺序和升级前一致。

## 非目标

- 不做按名称、集数、更新时间等规则的自动排序。
- 不改变 m3u 导出的条目顺序（导出顺序始终跟详情页一致，与卡片顺序无关）。
- 不做多选批量排序，也不引入服务端排序字段的单独查询接口。

## 影响面

| 位置 | 改动 |
| --- | --- |
| `frontend/src/tools/bf-subscriptions/bf-subscriptions.tsx` | 拖动容器、整卡拖动、乐观更新 |
| `frontend/src/tools/bf-subscriptions/api.ts` | 新增 `reorderSubscriptions` |
| `frontend/package.json` | 新增 `@dnd-kit/core`、`sortable`、`utilities`、`modifiers` |
| `internal/repo/subscriptions/store.go` | 文件版本 2、顺序持久化、`Reorder` |
| `internal/repo/subscriptions/store_test.go` | 顺序、迁移、非法排列的测试 |
| `internal/usecase/subscription/service.go` | `Store` 接口加 `Reorder`，新增 `ErrBadOrder` |
| `internal/usecase/subscription/service_test.go` | 透传测试 |
| `api/subscriptions.go` | 新增 `PUT /api/bf/subscriptions/order` |
| `api/cors.go` | `Access-Control-Allow-Methods` 加 `PUT` |
| `api/subscriptions_test.go`、`api/protocol_test.go`、`api/router_test.go` | 端点测试、协议登记、预检测试 |

## 方案

**A. dnd-kit + 服务端持久化（选定）**。`@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities` + `@dnd-kit/modifiers`（6.3.1 / 10.0.0 / 3.2.2 / 9.0.0）。成熟方案，shadcn 的 data table 拖拽示例用的就是它；指针、触屏、键盘都有现成传感器。顺序写进 `subscriptions.json`，重启和换设备都一致。代价是新增依赖和一次存储格式升级。

**B. 原生 HTML5 拖拽 + 服务端持久化**。不加依赖，但没有触屏和键盘支持，拖拽影像、占位、自动滚动都要自己处理，代码量不比 A 少，体验更差。

**C. 只在前端 localStorage 存顺序**。改动最小，但换浏览器、清缓存就丢，局域网另一台设备看到的顺序不同。订阅数据本身在服务端，顺序也应该在服务端。

选 A 的理由：这是唯一同时满足「能留得住」和「三种输入方式都能用」的方案。

## 设计

### 拖动交互

- 整张卡片就是拖动区域，不加手柄，也不新增任何按钮；标题链接和下载、复制、播放、删除按钮照常可点。
- 鼠标用 `MouseSensor`，8px 激活距离：按住卡片不动是普通点击，移动超过 8px 才开始拖。dnd-kit 在拖动激活后会在 document 的捕获阶段 `stopPropagation`，但这只挡传播、不挡 `<a>` 的默认跳转；如果从标题起手拖，mouseup 仍可能落在链接上并打开详情页。所以拖动结束后的 250ms 内，应用在 document 捕获阶段补一次 `preventDefault()`，普通点击不受影响。
- 触屏用 `TouchSensor`，按住 250ms 才进入拖动（容差 5px），快速上下滑动仍然正常滚动列表；不给卡片加 `touch-action: none`，否则整页没法滚。
- 键盘用 `KeyboardSensor` 配 `sortableKeyboardCoordinates`：卡片本身可聚焦（`tabIndex=0`，`role="group"`），空格拿起、方向键移动、空格放下、Esc 取消。`DndContext` 提供中文操作说明和播报文案，不用默认英文。
- 列表用 `SortableContext` + `verticalListSortingStrategy`，拖动限制在纵轴。
- 可拖动状态靠光标和拖动中的视觉反馈表达：卡片 `cursor-grab`，拖动时 `cursor-grabbing` 并加 ring 和阴影抬升一层，被让位的卡片按 dnd-kit 的 transform 平滑过渡；卡片聚焦时用现有 focus ring。不额外放提示文字。

### 保存与失败处理

- 松手后先用 `arrayMove` 算出新顺序并写入 SWR 缓存（乐观更新），再调用 `reorderSubscriptions(ids)`；成功后不重新拉取。
- 失败时先恢复本地的旧顺序，再让 SWR 重新拉取服务端真实顺序；`request` 默认会弹错误 toast，组件只在控制台补一条原始错误。不回滚到本地旧快照后就停住，因为服务端可能已经变了。
- 保存顺序请求进行中，卡片的操作按钮临时禁用，避免拖动与刷新、删除交叉。

### 存储（repo/subscriptions）

- `fileVersion` 升到 2。version 2 的文件里，`subscriptions` 数组的顺序就是显示顺序。
- `List()` 不再排序，直接返回数组副本。
- `Put()`：已存在则原位替换，新订阅插到数组最前，保持「新加的在上」的现有观感。
- `Delete()` 维持其余元素的相对顺序。
- 读取 version 0 或 1 的文件时，按 `CreatedAt` 倒序排一次再进内存，等价于升级前的显示顺序；下次任何写入都保存成 version 2。version 2 不再排序，手动顺序不会被覆盖。
- 新增 `Reorder(ids []string) error`：要求 ids 是当前全部订阅 id 的一个排列，数量、重复、未知 id 任一不符就返回 `ErrBadOrder`，不改内存也不写文件；合法则原子写入后替换内存。

### 用例（usecase/subscription）

- `Store` 接口加 `Reorder([]string) error`。
- 新增哨兵错误 `ErrBadOrder`。
- `Service.Reorder(ids []string) error` 透传给 store。

### HTTP（api/subscriptions.go）

```
PUT /api/bf/subscriptions/order   {"ids":["sub_a","sub_b"]}   成功 204，无 body
```

- body 不是合法 JSON 对象 → 400 `bad_request`；ids 与现有订阅不一致 → 400 `bad_request`，message 是「订阅顺序已变化，请刷新后重试」。
- 不新增错误码，避免为一次前端重试增加协议常量；`bad_request` 本来就是这一类输入错误。
- 路由登记到 `api/protocol_test.go` 的 `apiEndpoints`，成功探针用 `{"ids":["probe"]}`，失败探针用空 body。
- `PUT` 不是 CORS 简单方法，`api/cors.go` 的 `Access-Control-Allow-Methods` 要加 `PUT`，`TestRouterOptionsPreflightAllowsWriteMethods` 的方法列表同步加 `PUT`；否则 Wails 窗口和 Vite 页面里的排序请求会在浏览器层被拦下。

## 遗留与取舍

- version 1 文件在第一次写入之前不会主动升级，读取时按创建时间倒序临时计算，行为和升级前一致。
- 另一种存法是保持 version 1、给每条订阅加 `order` 字段。好处是旧版本程序还能读；代价是每次排序要重写所有条目、旧条目要补默认值，而且数组顺序和 `order` 成了两个顺序来源。选版本号，因为数组顺序本身就是排序结果，少一套字段和校验。升级后用旧版本程序打开会报“不支持的文件版本”，自用单机接受。
- 多台设备同时操作时，后提交的保存可能因为 ids 对不上而失败；前端刷新后重试即可，不做自动合并。
- 拖动中的阴影强度、播报文案的具体措辞、长按阈值留给实现决定，要求只用现有语义色和 spacing token。
- 整卡可拖的代价：按住按钮或链接超过 8px 会被当成拖动，点击目标周围没有缓冲带；这是「不新增按钮」换来的，接受。拖动结束后的 250ms 内任何点击都会被吞掉一次，用来防止误开链接，时间窗口比 dnd-kit 自带的 50ms 稍宽。

## 验证

- `go test ./...`：存储顺序、迁移、非法排列、接口协议覆盖全部通过。
- `cd frontend && pnpm typecheck`：无错误。
- `cd frontend && pnpm format`：格式化后无残留改动。
- `wails3 package`：打包无告警。
- 手动：`wails3 dev` 里拖动两张卡片，确认顺序变化；重启应用确认顺序保留；用键盘 Tab 聚焦卡片后按空格加方向键再排一次；确认点标题链接和操作按钮仍然生效。
