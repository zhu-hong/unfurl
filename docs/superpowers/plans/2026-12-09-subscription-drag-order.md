# 暴风资源订阅拖动排序 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让暴风资源订阅卡片可以整卡拖动排序，顺序持久化到服务端并兼容旧订阅文件。

**Architecture:** 存储层把 `subscriptions.json` 升到 version 2，数组顺序就是显示顺序；用例层透传 `Reorder`；HTTP 增加 `PUT /api/bf/subscriptions/order`。前端用 dnd-kit 做整卡拖动的乐观更新，失败时恢复旧顺序并重新拉取。

**Tech Stack:** Go 1.26 / gin / Wails v3；React 19 / TypeScript / SWR / dnd-kit；pnpm + Biome。

**Spec:** `docs/superpowers/specs/2026-12-09-subscription-drag-order-design.md`

## Global Constraints

- 注释和文档用中文；界面文案不写介绍性文字。
- 交付不带告警：测试、类型检查、格式化、构建的 warning 一律清零。
- 新增或修改 `/api` 路由必须登记 `api/protocol_test.go` 的 `apiEndpoints`，并跑 `go test ./api`。
- CORS 的 `Access-Control-Allow-Methods` 要包含新方法 `PUT`，否则跨源排序请求被浏览器拦下。
- 前端请求只走 `frontend/src/lib/http.ts` 的 `request<T>`；错误默认由 `request` 弹 top-center toast。
- 前端改完跑 `cd frontend && pnpm format`（Biome，只格式化）。
- 样式只用现有语义色和 spacing token，不写死颜色、字号、像素。
- 三端都要成立：macOS Wails、Windows Wails、普通浏览器；不引入平台专属调用。
- git 提交在执行前单独向用户确认，确认后每个任务结束提交一次。

## Review Focus

- 旧 version 1 文件加载后顺序不能整体颠倒：`TestStoreMigratesLegacyOrder` 覆盖。
- 拖动激活后松开不能误触标题链接或操作按钮：dnd-kit 只 stopPropagation，挡不住 `<a>` 默认跳转；拖动结束后 250ms 内在 document 捕获阶段补 preventDefault，Task 5 用真实浏览器输入验证。
- 排序保存失败后界面顺序不能停在一个没存下的状态：失败时恢复旧快照并重新拉取，Task 5 手动验证。
- 触屏上下滑动不能被拖动手势吃掉：`TouchSensor` 250ms 延迟，Task 5 在浏览器里验证。
- 0 条或 1 条订阅时列表照常渲染、没有控制台报错：Task 5 手动验证。

---

### Task 1: 存储保留手动顺序

**Files:**
- Modify: `internal/repo/subscriptions/store.go`
- Modify: `internal/usecase/subscription/service.go`（只加 `ErrBadOrder`）
- Test: `internal/repo/subscriptions/store_test.go`

**Interfaces:**
- Consumes: 现有 `subscription.Subscription`、`bfzy.Episode`。
- Produces:
  - `subscriptions.NewStore(path string) *Store` 不变
  - `(*Store).Reorder(ids []string) error`
  - `subscription.ErrBadOrder error`

- [ ] **Step 1: 写失败的测试**

在 `store_test.go` 补 `bytes`、`encoding/json`、`errors` import。把 `TestStoreListsNewestFirst` 换成 `TestStorePrependsNewSubscription`，断言“后 Put 的条目排最前，与 createdAt 无关”：

```go
func TestStorePrependsNewSubscription(t *testing.T) {
	store, _ := newTestStore(t)
	if err := store.Put(testSubscription("sub_new", "新", time.Now())); err != nil {
		t.Fatalf("Put new: %v", err)
	}
	if err := store.Put(testSubscription("sub_old", "旧", time.Now().Add(-time.Hour))); err != nil {
		t.Fatalf("Put old: %v", err)
	}

	got, err := store.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(got) != 2 || got[0].ID != "sub_old" || got[1].ID != "sub_new" {
		t.Fatalf("order = %+v", got)
	}
}
```

再新增下面三个测试：

```go
func TestStoreReorderPersistsAcrossInstances(t *testing.T) {
	store, path := newTestStore(t)
	for _, sub := range []subscription.Subscription{
		testSubscription("sub_a", "A", time.Now().Add(-2*time.Hour)),
		testSubscription("sub_b", "B", time.Now().Add(-time.Hour)),
		testSubscription("sub_c", "C", time.Now()),
	} {
		if err := store.Put(sub); err != nil {
			t.Fatalf("Put %s: %v", sub.ID, err)
		}
	}
	if err := store.Reorder([]string{"sub_a", "sub_c", "sub_b"}); err != nil {
		t.Fatalf("Reorder: %v", err)
	}

	reloaded := subscriptions.NewStore(path)
	got, err := reloaded.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	want := []string{"sub_a", "sub_c", "sub_b"}
	if len(got) != len(want) {
		t.Fatalf("subscriptions = %d, want %d", len(got), len(want))
	}
	for i, id := range want {
		if got[i].ID != id {
			t.Fatalf("order[%d] = %q, want %q", i, got[i].ID, id)
		}
	}
}

func TestStoreReorderRejectsBadIDs(t *testing.T) {
	store, path := newTestStore(t)
	if err := store.Put(testSubscription("sub_a", "A", time.Now())); err != nil {
		t.Fatalf("Put a: %v", err)
	}
	if err := store.Put(testSubscription("sub_b", "B", time.Now())); err != nil {
		t.Fatalf("Put b: %v", err)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}

	for _, ids := range [][]string{
		{"sub_a"},
		{"sub_a", "missing"},
		{"sub_a", "sub_a"},
		nil,
	} {
		if err := store.Reorder(ids); !errors.Is(err, subscription.ErrBadOrder) {
			t.Fatalf("Reorder(%v) = %v, want ErrBadOrder", ids, err)
		}
	}

	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if !bytes.Equal(before, after) {
		t.Fatal("file changed after a rejected reorder")
	}
	got, err := store.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(got) != 2 || got[0].ID != "sub_b" || got[1].ID != "sub_a" {
		t.Fatalf("order after rejected reorder = %+v", got)
	}
}

func TestStoreMigratesLegacyOrder(t *testing.T) {
	path := filepath.Join(t.TempDir(), "subscriptions.json")
	legacy := []byte(`{
  "version": 1,
  "subscriptions": [
    {"id":"sub_old","name":"旧","url":"https://example.com/old","episodes":[],"createdAt":"2026-12-01T00:00:00Z","updatedAt":"2026-12-01T00:00:00Z"},
    {"id":"sub_new","name":"新","url":"https://example.com/new","episodes":[],"createdAt":"2026-12-02T00:00:00Z","updatedAt":"2026-12-02T00:00:00Z"}
  ]
}`)
	if err := os.WriteFile(path, legacy, 0o600); err != nil {
		t.Fatalf("write file: %v", err)
	}

	store := subscriptions.NewStore(path)
	got, err := store.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(got) != 2 || got[0].ID != "sub_new" || got[1].ID != "sub_old" {
		t.Fatalf("legacy order = %+v", got)
	}

	if err := store.Put(testSubscription("sub_latest", "最新", time.Now())); err != nil {
		t.Fatalf("Put: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	var stored struct {
		Version       int `json:"version"`
		Subscriptions []struct {
			ID string `json:"id"`
		} `json:"subscriptions"`
	}
	if err := json.Unmarshal(data, &stored); err != nil {
		t.Fatalf("decode file: %v", err)
	}
	if stored.Version != 2 {
		t.Fatalf("version = %d, want 2", stored.Version)
	}
	want := []string{"sub_latest", "sub_new", "sub_old"}
	for i, id := range want {
		if stored.Subscriptions[i].ID != id {
			t.Fatalf("file order[%d] = %q, want %q", i, stored.Subscriptions[i].ID, id)
		}
	}
}

func TestStorePutKeepsPositionWhenUpdating(t *testing.T) {
	store, _ := newTestStore(t)
	for _, sub := range []subscription.Subscription{
		testSubscription("sub_a", "A", time.Now().Add(-2*time.Hour)),
		testSubscription("sub_b", "B", time.Now().Add(-time.Hour)),
		testSubscription("sub_c", "C", time.Now()),
	} {
		if err := store.Put(sub); err != nil {
			t.Fatalf("Put %s: %v", sub.ID, err)
		}
	}

	if err := store.Put(testSubscription("sub_a", "A 改了名", time.Now())); err != nil {
		t.Fatalf("Put updated: %v", err)
	}
	got, err := store.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	want := []string{"sub_c", "sub_b", "sub_a"}
	for i, id := range want {
		if got[i].ID != id {
			t.Fatalf("order[%d] = %q, want %q", i, got[i].ID, id)
		}
	}
	if got[2].Name != "A 改了名" {
		t.Fatalf("updated name = %q", got[2].Name)
	}
}
```

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./internal/repo/subscriptions`
Expected: 编译失败，提示 `store.Reorder undefined`、`undefined: subscription.ErrBadOrder`。

- [ ] **Step 3: 加 `ErrBadOrder`**

`internal/usecase/subscription/service.go` 的哨兵错误块里加：

```go
// ErrBadOrder reports an id list that is not a permutation of the stored subscriptions.
ErrBadOrder = errors.New("invalid subscription order")
```

- [ ] **Step 4: 改 `store.go`**

- `const fileVersion = 2`。
- `List()` 删除 `sort.SliceStable`，按 `s.subs` 原顺序返回副本；注释改成“按显示顺序”。
- `Put()`：已存在则原位替换；不存在则插到最前：`next = append([]subscription.Subscription{clone(sub)}, next...)`。
- `load()`：版本校验接受 `0`、`1`、`fileVersion`；读入后如果 `stored.Version < fileVersion`，按 `CreatedAt` 倒序 `sort.SliceStable` 排一次，并加一行注释说明旧文件的数组只是新增顺序。
- 新增 `Reorder`：持锁检查 `s.err`；`len(ids) != len(s.subs)` 或 ids 有重复、未知项时返回 `subscription.ErrBadOrder`；合法时按 ids 重排 `next`，`s.write(next)` 成功后替换 `s.subs`。

- [ ] **Step 5: 跑测试确认通过**

Run: `go test ./internal/repo/subscriptions -v`
Expected: 全部 PASS，包括新增的四个测试。

- [ ] **Step 6: 全量编译测试**

Run: `go test ./...`
Expected: 全部 PASS（此时接口还没加 `Reorder`，`api` 的 memoryStore 不受影响）。

- [ ] **Step 7: 提交（先确认）**

```bash
git add internal/repo/subscriptions internal/usecase/subscription/service.go
git commit -m "feat: 订阅存储保留手动排序"
```

---

### Task 2: 用例透传 Reorder

**Files:**
- Modify: `internal/usecase/subscription/service.go`
- Modify: `internal/usecase/subscription/service_test.go`
- Modify: `api/subscriptions_test.go`（只把 `memoryStore` 换成有序实现）
- Test: `internal/usecase/subscription/service_test.go`

**Interfaces:**
- Consumes: Task 1 的 `(*Store).Reorder`、`subscription.ErrBadOrder`。
- Produces:
  - `subscription.Store` 接口新增 `Reorder(ids []string) error`
  - `(*subscription.Service).Reorder(ids []string) error`

- [ ] **Step 1: 写失败的测试**

`service_test.go` 的 `fakeStore` 加字段 `reordered []string`、`reorderErr error`，并新增：

```go
func (f *fakeStore) Reorder(ids []string) error {
	if f.reorderErr != nil {
		return f.reorderErr
	}
	f.reordered = append([]string(nil), ids...)
	return nil
}

func TestReorderPassesIDsToStore(t *testing.T) {
	store := newFakeStore(
		oldSubscription("sub_a", "A", "https://example.com/a"),
		oldSubscription("sub_b", "B", "https://example.com/b"),
	)
	svc := newService(&fakePageSource{}, store)

	if err := svc.Reorder([]string{"sub_b", "sub_a"}); err != nil {
		t.Fatalf("Reorder: %v", err)
	}
	if !slices.Equal(store.reordered, []string{"sub_b", "sub_a"}) {
		t.Fatalf("reordered = %v", store.reordered)
	}
}

func TestReorderReturnsStoreError(t *testing.T) {
	store := newFakeStore()
	store.reorderErr = subscription.ErrBadOrder
	svc := newService(&fakePageSource{}, store)

	if err := svc.Reorder([]string{"missing"}); !errors.Is(err, subscription.ErrBadOrder) {
		t.Fatalf("Reorder = %v, want ErrBadOrder", err)
	}
}
```

补 `slices` import。

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./internal/usecase/subscription`
Expected: 编译失败，提示 `svc.Reorder undefined`（`fakeStore.Reorder` 已经能满足编译，所以失败点在 Service 方法）。

- [ ] **Step 3: 加接口方法和 Service 方法**

`service.go`：

```go
type Store interface {
	List() ([]Subscription, error)
	Get(id string) (Subscription, bool, error)
	Put(Subscription) error
	Delete(id string) (bool, error)
	Reorder(ids []string) error
}
```

```go
// Reorder replaces the display order with ids, which must name every stored
// subscription exactly once.
func (s *Service) Reorder(ids []string) error {
	return s.store.Reorder(ids)
}
```

- [ ] **Step 4: 把 api 测试的 memoryStore 改成有序实现**

`api/subscriptions_test.go` 里 `memoryStore` 从 `map` 改成切片，行为对齐真实 store：
- `List()` 返回切片副本；
- `Get()` 按 id 查切片；
- `Put()` 已存在原位替换，新条目插到最前；
- `Delete()` 删掉并保持其余顺序；
- `Reorder(ids)` 校验排列，非法返回 `subscription.ErrBadOrder`；
- 每个方法先检查 `m.err`（现有 `&memoryStore{err: errors.New("boom")}` 的用法不变）。

- [ ] **Step 5: 跑测试确认通过**

Run: `go test ./...`
Expected: 全部 PASS。

- [ ] **Step 6: 提交（先确认）**

```bash
git add internal/usecase/subscription api/subscriptions_test.go
git commit -m "feat: 订阅用例支持保存排序"
```

---

### Task 3: HTTP 排序端点

**Files:**
- Modify: `api/subscriptions.go`
- Modify: `api/cors.go`
- Modify: `api/router_test.go`
- Modify: `api/protocol_test.go`
- Test: `api/subscriptions_test.go`

**Interfaces:**
- Consumes: Task 2 的 `(*subscription.Service).Reorder(ids []string) error`、`subscription.ErrBadOrder`。
- Produces:
  - `PUT /api/bf/subscriptions/order`，body `{"ids":["sub_a","sub_b"]}`，成功 `204`
  - 失败 `400`，code `bad_request`，message `订阅顺序已变化，请刷新后重试`

- [ ] **Step 1: 写失败的测试**

`api/subscriptions_test.go` 新增：

```go
func TestReorderSubscriptions(t *testing.T) {
	second := seedSubscription()
	second.ID = "probe2"
	second.Name = "另一部"
	second.URL = "https://example.com/other"
	svc := subscription.New(
		&fakePageSource{body: subscriptionPageHTML("某剧", "第1集$https://cdn.example.com/1.m3u8"), final: mustParseURL()},
		newMemoryStore(seedSubscription(), second),
		&fakeSaver{},
	)
	engine := newSubscriptionEngine(svc)

	rec := doJSON(t, engine, http.MethodPut, "/api/bf/subscriptions/order", `{"ids":["probe2","probe"]}`)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	rec = doJSON(t, engine, http.MethodGet, "/api/bf/subscriptions", "")
	var list []subscriptionBody
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(list) != 2 || list[0].ID != "probe2" || list[1].ID != "probe" {
		t.Fatalf("order = %+v", list)
	}
}

func TestReorderSubscriptionsRejectsUnknownIDs(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPut, "/api/bf/subscriptions/order", `{"ids":["missing"]}`)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := decodeError(t, rec).Code; got != CodeBadRequest {
		t.Fatalf("code = %q, want %q", got, CodeBadRequest)
	}
}

func TestReorderSubscriptionsRejectsMalformedBody(t *testing.T) {
	engine := newSubscriptionEngine(newTestSubscriptionService())
	rec := doJSON(t, engine, http.MethodPut, "/api/bf/subscriptions/order", "nope")

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := decodeError(t, rec).Code; got != CodeBadRequest {
		t.Fatalf("code = %q, want %q", got, CodeBadRequest)
	}
}
```

`api/router_test.go` 的 `TestRouterOptionsPreflightAllowsWriteMethods` 方法列表加 `http.MethodPut`。

- [ ] **Step 2: 跑测试确认失败**

Run: `go test ./api`
Expected: 三个新测试返回 404 或 405，预检测试在 PUT 上失败。

- [ ] **Step 3: 实现端点和 CORS**

`api/cors.go`：`Access-Control-Allow-Methods` 改成 `"GET, POST, PUT, DELETE, OPTIONS"`。

`api/subscriptions.go`：

```go
type reorderSubscriptionsRequest struct {
	IDs []string `json:"ids"`
}
```

路由加在列表路由旁边：

```go
api.PUT("/bf/subscriptions/order", reorderSubscriptions(deps))
```

```go
func reorderSubscriptions(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var request reorderSubscriptionsRequest
		if err := c.ShouldBindJSON(&request); err != nil {
			abortWithError(c, http.StatusBadRequest, CodeBadRequest, "request body must be a JSON object")
			return
		}
		if err := deps.Subscriptions.Reorder(request.IDs); err != nil {
			abortWithSubscriptionError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}
```

`abortWithSubscriptionError` 加分支（放在 default 前）：

```go
case errors.Is(err, subscription.ErrBadOrder):
	abortWithError(c, http.StatusBadRequest, CodeBadRequest, "订阅顺序已变化，请刷新后重试")
```

- [ ] **Step 4: 登记协议探针**

`api/protocol_test.go` 的 `apiEndpoints` 加：

```go
{
	method: http.MethodPut,
	path:   func(string) string { return "/api/bf/subscriptions/order" },
	body:   func(string) string { return `{"ids":["probe"]}` },
	want:   "empty",
},
```

失败探针用空 body，`ShouldBindJSON` 报错，正好覆盖 400 分支。

- [ ] **Step 5: 跑测试确认通过**

Run: `go test ./api -v`
Expected: 全部 PASS，`TestAPIEndpointProtocolCoverage` 的 success/failure 子测试都过。

Run: `go test ./...`
Expected: 全部 PASS。

- [ ] **Step 6: 提交（先确认）**

```bash
git add api
git commit -m "feat: 新增订阅排序接口"
```

---

### Task 4: 前端整卡拖动

**Files:**
- Modify: `frontend/package.json`、`frontend/pnpm-lock.yaml`
- Modify: `frontend/src/tools/bf-subscriptions/api.ts`
- Modify: `frontend/src/tools/bf-subscriptions/bf-subscriptions.tsx`

**Interfaces:**
- Consumes: `PUT /api/bf/subscriptions/order`。
- Produces: `reorderSubscriptions(ids: string[]): Promise<void>`（`./api` 导出）。

- [ ] **Step 1: 安装依赖**

Run: `cd frontend && pnpm add @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities @dnd-kit/modifiers`
Expected: `package.json` 出现四个依赖，`pnpm-lock.yaml` 更新。

- [ ] **Step 2: 加接口客户端**

`api.ts`：

```ts
// reorderSubscriptions 提交整份显示顺序。失败由 request 弹错误 toast，页面会回滚并重新拉取。
export function reorderSubscriptions(ids: string[]): Promise<void> {
	return request<void>(`${BASE}/order`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ids }),
	})
}
```

- [ ] **Step 3: 改页面**

`bf-subscriptions.tsx`：

- import：

```tsx
import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	MouseSensor,
	TouchSensor,
	type Announcements,
	type ScreenReaderInstructions,
	type UniqueIdentifier,
	useSensor,
	useSensors,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
	arrayMove,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
```

- 组件内加 `const [reordering, setReordering] = useState(false)` 和传感器：

```tsx
const sensors = useSensors(
	useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
	useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
	useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
)
```

- 保存顺序：

```tsx
const move = async (next: Subscription[]) => {
	const previous = data ?? []
	setReordering(true)
	try {
		await mutate(next, { optimisticData: next, populateCache: true, revalidate: false })
		await reorderSubscriptions(next.map((sub) => sub.id))
	} catch (cause) {
		console.error('保存订阅排序失败', cause)
		// 失败时先回到本地的旧顺序，再让 SWR 拉一次服务端真实顺序。
		await mutate(previous, { optimisticData: previous, populateCache: true, revalidate: true })
	} finally {
		setReordering(false)
	}
}

const handleDragEnd = (event: DragEndEvent) => {
	if (!data || reordering) {
		return
	}
	const { active, over } = event
	if (!over || active.id === over.id) {
		return
	}
	const oldIndex = data.findIndex((sub) => sub.id === active.id)
	const newIndex = data.findIndex((sub) => sub.id === over.id)
	if (oldIndex < 0 || newIndex < 0) {
		return
	}
	void move(arrayMove(data, oldIndex, newIndex))
}
```

- 播报文案（`data` 闭包里取名字）：

```tsx
const nameOf = (id: UniqueIdentifier) =>
	data?.find((sub) => sub.id === id)?.name ?? '卡片'

const announcements: Announcements = {
	onDragStart({ active }) {
		return `已拿起 ${nameOf(active.id)}`
	},
	onDragOver({ active, over }) {
		return over
			? `${nameOf(active.id)} 移到了 ${nameOf(over.id)} 的位置`
			: `${nameOf(active.id)} 移出了列表`
	},
	onDragEnd({ active, over }) {
		return over
			? `${nameOf(active.id)} 已放下，位于 ${nameOf(over.id)} 的位置`
			: `${nameOf(active.id)} 已放下`
	},
	onDragCancel({ active }) {
		return `已取消拖动 ${nameOf(active.id)}`
	},
}

const screenReaderInstructions: ScreenReaderInstructions = {
	draggable:
		'按空格键拿起卡片，用上下方向键移动，按空格键放下，按 Escape 取消。',
}
```

- `SubscriptionRow` 里用 `useSortable`，把 ref、listeners、attributes 放到 `Card` 上：

```tsx
const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
	useSortable({ id: sub.id, disabled: busy })

<Card
	ref={setNodeRef}
	style={{ transform: CSS.Transform.toString(transform), transition }}
	{...attributes}
	{...listeners}
	role="group"
	tabIndex={0}
	aria-roledescription="可拖动排序"
	aria-label={`${sub.name}，拖动排序`}
	size="sm"
	className={[
		'cursor-grab focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
		isDragging ? 'cursor-grabbing shadow-lg ring-2 ring-ring/40' : '',
	].join(' ')}
>
```

注意属性覆盖顺序：`role`、`tabIndex`、`aria-roledescription`、`aria-label` 必须写在 `{...attributes}` 之后。`Card` 在 React 19 下通过 `ComponentProps<'div'>` 接收 `ref`；如果 `tsc` 拒绝，就用一个 `div` 包住 `Card`，把 ref 和 listeners 放在外层 `div` 上。

- 列表包在 `DndContext` + `SortableContext` 里，`busy` 加上 `reordering`：

```tsx
<DndContext
	sensors={sensors}
	collisionDetection={closestCenter}
	modifiers={[restrictToVerticalAxis]}
	accessibility={{ announcements, screenReaderInstructions }}
	onDragEnd={handleDragEnd}
>
	<SortableContext
		items={data.map((sub) => sub.id)}
		strategy={verticalListSortingStrategy}
	>
		<div className="flex flex-col gap-2">{/* 现有 map */}</div>
	</SortableContext>
</DndContext>
```

`busy` 改为 `refreshingId !== null || savingId !== null || playingId !== null || reordering`，拖动保存期间卡片按钮禁用。

- [ ] **Step 4: 类型检查**

Run: `cd frontend && pnpm typecheck`
Expected: 无错误。

- [ ] **Step 5: 格式化**

Run: `cd frontend && pnpm format`
Expected: 成功；`git diff --stat` 里只有本次涉及的四个文件被改动或被格式化。

- [ ] **Step 6: 构建**

Run: `cd frontend && pnpm build`
Expected: 成功，无 warning。

- [ ] **Step 7: 手动验证拖动**

Run: `wails3 dev`
在订阅页确认：
1. 拖动卡片能换位，松手后顺序保持；
2. 点标题链接、四个操作按钮仍然生效，拖动后松开不会误开链接；
3. Tab 聚焦卡片后空格拿起、方向键移动、空格放下；
4. 刷新页面顺序不回退；
5. 0 条和 1 条订阅时页面正常。

如果启动窗口不方便操作，可用 `wails-mcp` 建带 `mcp` 标签的构建，通过 DOM 求值派发 mousedown/mousemove/mouseup 验证。

- [ ] **Step 8: 提交（先确认）**

```bash
git add frontend/package.json frontend/pnpm-lock.yaml frontend/src/tools/bf-subscriptions
git commit -m "feat: 订阅卡片支持拖动排序"
```

---

### Task 5: 终验

**Files:** 不新增文件。

- [ ] **Step 1: Go 全量测试**

Run: `go test ./...`
Expected: 全部 PASS。

- [ ] **Step 2: 前端类型检查和格式化**

Run: `cd frontend && pnpm typecheck && pnpm format`
Expected: 无错误；format 后没有新的未格式化改动。

- [ ] **Step 3: 打包两个平台**

Run: `wails3 package`
Expected: 成功，无 warning。

Run: `wails3 build GOOS=windows GOARCH=amd64`
Expected: 成功，无 warning，产物 `bin/unfurl.exe`。

- [ ] **Step 4: 检查最终 diff**

Run: `git status --short && git diff --stat`
Expected: 只有计划内的文件；没有构建产物、临时文件或格式化噪声。

- [ ] **Step 5: 重启验证顺序持久化**

手动（`wails3 dev` 或已打包的 app）：拖动排序后退出并重新打开，确认顺序保留；检查 `~/Library/Application Support/Unfurl/subscriptions.json` 的 `version` 是 2，数组顺序与界面一致。
