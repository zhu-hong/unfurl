# 同频文件消息：内容哈希秒传、分片上传与可续传下载设计

状态：已实施（2026-12-19）

## 意图

同频（`/tools/chat`）在房间内互发文件。浏览器上传的文件不整份读进内存，按内容哈希去重，相同内容直接秒传；已完成的内容跨进程重启保留。大文件上传和下载都不卡界面，中断后可以接着传。多选文件时按队列发送，每个文件的分片并发上传。

## 目标

1. Wails 窗口发文件零拷贝：原生对话框选路径，后端登记原路径，不复制文件内容。
2. 浏览器（没有 Wails 桥接）发文件时在 Web Worker 里计算内容哈希（32 MiB 及以下全量 SHA-256；更大的文件按抽样规则，见「内容哈希规则」），再让服务端按 hash + 大小判定：命中内容缓存直接生成 ready 记录（秒传，0 字节上传），同一内容上传中的会话可被新记录复用并补缺，未命中按 16 MiB 分片上传。浏览器不保存哈希或 uploadId 索引，也不根据文件名/大小/修改时间判定秒传。
3. 每个文件最多 4 路分片并发；多选文件时最多 3 个文件任务活跃，其余任务等待。
4. 已完成内容持久缓存：发送方进程退出、重启后仍能秒传；上传中的分片暂存按进程实例隔离并清理；不设总缓存配额，设置中可查看已用缓存并清空。
5. 上传中断后重选同一文件从缺失分片继续；单片网络错误自动重试。complete 由服务端按同一规则复算内容 hash。
6. Wails 窗口接收文件：应用内进度，保存到用户选的位置，中断后再次下载能续传。
7. 浏览器里点下载交给浏览器原生下载。
8. 文件消息和文字消息共用一条时间线、同一套分组和头像。

## 非目标

- 公网穿透、跨网段发现、鉴权、加密。沿用「同网段任何人都能进」的信任模型，文件 URL 靠随机记录 ID 不可猜。
- 离线消息、历史消息、文件列表页、接收方自动保存副本。
- 拖拽、粘贴、图片缩略图和音视频预览。
- 浏览器里的应用内下载进度和续传（用浏览器自带）。
- 下载取消；应用重启后恢复下载任务列表（`.part` 续传保留，但要重新点下载触发）。
- 上传会话跨进程恢复（会话是内存态，暂存分片退出即清）；已完成内容不随退出清除。
- 刷新后自动继续上传（要重新选同一个文件才触发）。
- 多标签页上传协调、定时清理缓存、自动淘汰旧内容。
- 对大文件逐字节的精确内容身份（大文件使用抽样哈希，见「内容哈希规则」的误判风险）。

## 约束

- `kind: "file"` 下行帧的四个字段（`name`、`size`、`mime`、`url`）不变，`url` 是完整 http 地址。
- 前端新增依赖 `hash-wasm` 4.13.0（流式 SHA-256，Web Worker 可用，局域网 http 页面没有 `crypto.subtle`）；Go 用标准库 `crypto/sha256`。不引入 axios、p-limit 等上传库。
- `/api/**` 遵守响应协议：JSON 端点成功直接返回业务对象；下载端点 Content-Type 非 JSON，成功不套信封，出错仍返回 JSON 错误信封。新路由登记 `api/protocol_test.go` 的 `apiEndpoints`，新错误码登记 `protocolCodes` 和触发用例。
- 主应用前端 JSON 请求走 `request<T>`；二进制分片走 `http-core.ts` 的 XHR 上传帮助函数以取得上传进度，错误仍解析同一错误信封。Wails 绑定在 `hasWails` 分支里动态 import。`request<T>`/`fetchJSON` 的 `signal` 与超时并存。
- 表单控件带唯一 id/name。界面只用语义颜色 token 和 spacing/text 类，三端（Wails macOS、Wails Windows、浏览器）都要跑。
- 每个浏览器分片 16 MiB。不设单文件大小上限和总缓存配额；创建时按 `free - reservedBytes` 检查磁盘可用空间（扣掉所有活跃上传已声明的大小）。
- 浏览器上传的 `hash` 是 64 位小写十六进制的 SHA-256 内容摘要（小文件全量，大文件抽样，见下节），`id` 是 32 位小写十六进制记录 id。

## 内容哈希规则

决定秒传和上传会话的 `hash` 是 64 位小写十六进制摘要：

- **大小 ≤ 32 MiB**：全文件 SHA-256，和旧版一致；已有小文件 blob 继续命中。
- **大小 > 32 MiB**：抽样 SHA-256。采样使用固定的 4 MiB 块（`HashSampleBlockSize`，与 16 MiB 上传分片无关）。计算 `SHA-256("unfurl-sampled-sha256-v1\n" || uint64_be(size) || data)`，其中 `data` 按文件顺序拼接：
  1. 第一个采样块完整的 4 MiB；
  2. 每个中间采样块（`blocks = ceil(size / 4 MiB)`，索引 1 到 `blocks-2`）的头部 4 KiB、正中间 4 KiB、尾部 4 KiB（区间起点是 `i*4MiB`、`i*4MiB + 2MiB - 2KiB`、`i*4MiB + 4MiB - 4KiB`）；
  3. 最后一个采样块的完整字节（整块 4 MiB，或不足 4 MiB 的尾块）。
- 以 8 GiB 文件为例，只读 33,529,856 字节（约 32 MiB，不到全量的 0.4%）。32 MiB 边界本身仍用全量 hash，33,554,433 字节开始的抽样向量见两端测试。
- Go 规则在 `internal/domain/chatfile/hash.go`（`UsesSampledHash`、`SampleHashRanges`、`SampledHashPreamble`），前端规则在 `frontend/src/lib/chat-hash-plan.ts`；两边用同一个固定向量 `4eebd7dc4c98d7b739d62720674a4a40205ce09d5b4e9e7c3dad9d073b0466bd`（内容 `byte(i % 251)`，大小 33,554,433）校验。
- **误判风险**：抽样 hash 不是逐字节的精确内容身份。大小相同、未采样位置不同但抽样位置相同的两个文件会被视为同一内容并秒传。接受这个概率性去重来换取大文件速度；它不用于加密或完整性保证。
- 旧版按全量 SHA-256 存放的 >32 MiB blob 不会命中新的抽样 hash，会重新上传；旧小文件缓存不受影响。

## 方案与数据模型

文件内容与文件记录分开：

- **内容 blob**：按内容 hash（小文件全量 SHA-256，大文件抽样 SHA-256）命名，`files/blobs/<hash>`，全进程共享、跨重启保留。大小就是文件实际字节数。
- **文件记录**（内存）：`{id, name, mime, size, hash, state, modTime}`；`id` 是每次发送生成的 32 位十六进制记录 id。记录分三类：
  - 分片上传记录：引用一个上传会话（上传中）或已引用 blob（ready）；
  - 秒传记录：创建时 blob 已存在，直接 ready，指向同一个 blob；
  - linked 记录：Wails 登记的原路径，不复制字节，`hash` 为空，不参与秒传和缓存统计。
- **上传会话**（内存）：内部 32 位十六进制 `uploadId`，包含 `hash`、`size`、分片位图、`receivedCount`、`completing`、`done` 通道和引用它的记录集合。同一个 `hash + size` 同时只有一个上传会话；后到的 `Create` 新建自己的记录并共享该会话与位图。任一记录 complete 成功后，会话里所有记录一起变 ready，各自保留自己的名字/mime。
- 记录和会话只在内存；blob 与 staging 分片写盘。

目录：`os.UserCacheDir()/Unfurl/files/`（macOS `~/Library/Caches/Unfurl/files/`，Windows `%LocalAppData%\Unfurl\files\`）。

```
files/
  blobs/<64 位 hash>                   持久，跨重启保留
  staging/<32 位 instanceId>/<uploadId>  本进程上传中的文件，退出删除
```

每次启动生成新的实例 ID 并创建自己的 staging 目录；HTTP 端口固定 `:12138`，绑定成功证明上一实例已退出，然后清掉其它 staging 实例目录和旧版遗留的顶层实例目录（只匹配 32 位 hex，绝不动 `blobs`）。退出时只删除本实例 staging，保留全部 blob。崩溃残留的 staging 由下次启动清掉。启动时用 `BlobUsage()` 扫 `blobs` 目录恢复已用缓存字节数。

### 创建与秒传

`POST /api/chat/files` 带 `hash`：

1. 校验名字、大小、mime、hash。`hash` 必须 64 位小写十六进制。
2. `BlobSize(hash)` 命中且大小与声明一致 → 直接建一条 ready 记录，返回 `state: "ready"`，不写字节。缓存里同一 hash 大小不一致按 `file_storage_failed` 处理。
3. 否则若存在相同 `hash + size` 的上传会话 → 新建本请求的记录并挂到该会话，返回 `state: "uploading"` 和共享的 `receivedChunks`。
4. 否则检查 `free - reservedBytes ≥ size`，通过后建 staging 文件和上传会话。没有总缓存配额（`storedBytes` 显示已用量，`reservedBytes` 是所有活跃上传会话已声明但尚未落盘的大小，用于磁盘预留），不会因缓存总量拒绝创建；相同内容的共享会话不重复建；linked 不占缓存统计。
5. 创建失败不新增记录。staging 文件使用 0600，数据目录 0700。

多文件同时上传同一内容时，各任务各自 `Create`，但共享上传会话；分片可以经任一记录写入（位图同一份），一个任务 complete 成功后其它记录也 ready。

### 分片与 complete

- `chunkSize = 16 MiB`；`chunks = ceil(size / chunkSize)`，0 字节文件 0 片。
- `PUT /api/chat/files/:id/chunks/:index` 接受任意顺序的 `[0, chunks)` 分片，写入 staging 文件的 `index * chunkSize` 偏移（用 `WriteAt`，不合并）。新片请求体长度必须等于该片预期长度，不含最后一片时的 `16 MiB`，最后一片为 `size - index*chunkSize`，不符返回 `file_chunk_size_mismatch` 且位图不置位。写入失败返回 `file_storage_failed` 且位图不置位。
- 已收到的分片重复 PUT 返回 204，不重写、不校验重复请求的 body 长度（重试幂等）。已 ready 的记录再 PUT 分片也返回 204，不写盘（共享会话 complete 与其它客户端在途重试竞争时不误报失败）。索引越界或不是数字返回 400 `file_bad_request`。
- `POST /api/chat/files/:id/complete`：位图不全返回 409 `file_incomplete`；再看 `staging` 实际大小等于声明大小（否则 `file_incomplete`）；然后按大小复算内容 hash（≤32 MiB 读全文件 SHA-256，>32 MiB 只读抽样区间 SHA-256）。哈希不等于创建时声明的 hash 返回 422 `file_hash_mismatch`，会话保持 uploading（客户端会删掉自己的记录并重试，服务端不自动删 staging）。
- 哈希一致后把 staging 文件移入 `blobs/<hash>`（`os.Rename`；如果同 hash 文件已存在且大小相同则丢弃 staging，这说明已有同样的内容）。所有共享该会话的记录置 ready，记录 modTime 统一；会话从索引里移除，`reservedBytes` 转成 `storedBytes`（若新建了 blob）。重复 complete 幂等。
- 哈希计算与 promote 在释放 `Service.mu` 之后进行；会话先标记 `completing`，其它 complete 调用等待 `done` 通道后重新检查状态。只有标记期间位图已满，所以重复分片写入走“已收到”分支不再改文件，避免和校验并发。
- `DELETE /api/chat/files/:id`：删除该记录。上传中记录若引用它的会话已没有记录，则删 staging、删会话并释放 reserved；`completing` 中的会话等校验结束后再清。删除 ready 记录**不删 blob**：内容留在持久缓存里继续供秒传和其它记录使用；旧消息里的该记录 URL 从此 404。删除 linked 只删登记不动源文件。浏览器每次重新选文件都会 POST 新建记录（秒传或挂到已存在会话），取消任务只删本次新建的记录，不会影响旧消息引用的记录。

### 持久缓存与清空

- `blobs` 不设 TTL，不做自动淘汰，也没有总缓存配额。已用量 `storedBytes` 在启动时从磁盘扫描，`CacheUsage()` 返回已用字节数。
- 设置「存储」分区只在 Wails 窗口中显示（`settingsSections` 里 `wailsOnly: true`，浏览器隐藏）；显示缓存目录和 `已用 X`，并提供「打开文件夹」和「清空缓存」。清空先二次确认，文案简洁说明「已分享的文件将无法下载」。
- Wails 绑定 `FileService.FileCacheInfo() FileCacheInfo`（`Used`/`Dir`）、`FileService.OpenFileCacheDir() error` 和 `FileService.ClearFileCache() (int64, error)`。`Dir` 来自 `main.go` 传给 FileService 的 `fileStoreRoot()`，打开文件夹在 macOS 用 `open`、Windows 用 `explorer.exe`（`internal/platform/openfolder` 按 build tag 分文件）。`ClearFileCache` 调用 `Service.ClearCache()`；还有上传会话时返回 `ErrCacheBusy`，前端提示「还有上传任务在进行，稍后再清空缓存」。
- `ClearCache` 删除全部 blob 并把已用量归零；如果 `BlobUsage` 重扫失败则返回 `file_storage_failed`。内存里的 ready 记录仍存在但对应 blob 缺失，下载返回 404；重新上传同内容后 blob 恢复，这些旧记录又能下载。退出进程后记录消失。

### 内存回收与过期

- `uploadSession.LastActivity` 在 Create、进入共享会话、WriteChunk（含幂等重传）等操作时更新。任何 Service 公共入口都会先在锁内 sweep：空闲超过 30 分钟且不在 `Completing` 的会话，从 `sessions` / `sessionsByHash` 删掉，删除它名下所有记录、staging 文件，减回 `reservedBytes`（位图随之释放）。正在 `Completing` 的会话不清理。
- `fileRecord.lastAccess` 在创建、Status、ReadyFile、Open 时更新；非上传中的记录平时超过 24 小时没有访问就从 `records` 删除。blob 不删，所以之后重新选同内容仍能秒传；旧文件消息的 URL 返回 404。上传中的记录随会话回收，不走记录超时。
- `ClearCache` 在 sweep 之后用 `len(sessions) > 0` 判断是否还有活跃上传，而不是看 `reservedBytes`（0 字节上传会话的 reserved 是 0）。因此关闭标签页后遗留的过期会话不会永远卡住「清空缓存」。
- 这两个超时是包内常量（`uploadIdleTimeout = 30m`、`recordIdleTimeout = 24h`），没有后台 goroutine；下一次 Service 调用会触发清理。

### Wails linked 文件

登记时记 `path`、`size`、`modTime`。下载前 `stat` 比对，不一致返回 `file_gone`（源文件被移动或修改过）。不参与 hash 和秒传，也不设单文件大小上限。

## HTTP 协议

前缀 `/api/chat`。

### 端点

| 方法 | 路径 | 用途 | 成功响应 |
|---|---|---|---|
| POST | `/files` | 创建记录/上传会话（可能秒传） | 201 状态 DTO |
| GET | `/files/:id` | 查上传/文件状态（续传恢复） | 200 状态 DTO |
| PUT | `/files/:id/chunks/:index` | 写一片 | 204 无内容 |
| POST | `/files/:id/complete` | 服务端校验并完成 | 200 `{id, name, size, mime}` |
| DELETE | `/files/:id` | 取消上传或删除记录 | 204 |
| GET | `/files/:id/content` | 下载（GET/HEAD，支持 Range） | 200/206 文件字节 |

状态 DTO（POST 和 GET 共用）：

```json
{
  "id": "32 位十六进制记录 id",
  "name": "截图.png",
  "size": 184320,
  "mime": "image/png",
  "hash": "64 位十六进制 SHA-256",
  "state": "uploading | ready",
  "chunks": 1,
  "chunkSize": 4194304,
  "receivedChunks": [0]
}
```

`receivedChunks` 是从小到大的已收支点索引数组；`ready` 时返回全部索引（0 字节为 `[]`），`uploading` 时返回位图里已收到的索引（乱序到达也按序返回）。`hash` 是创建时的声明哈希。`GET` 只支持分片上传记录；linked 和其它不存在的 ID 返回 404 `file_upload_not_found`。

**创建** body：`{name, size, mime, hash}`。`name` 1–255 个字符，不含 `/`、`\`、NUL 和控制字符；`size` 非负且不得超过 `int64`（没有单文件大小上限，创建时检查磁盘可用空间）；`mime` 可省略，最长 100 字符，缺省 `application/octet-stream`；`hash` 必填，64 位小写十六进制的内容摘要，规则见「内容哈希规则」。服务端只存元数据，不信任 mime 用于渲染：下载响应一律 `Content-Disposition: attachment` 和 `X-Content-Type-Options: nosniff`。

**complete**：成功置 ready，重复 complete 幂等返回当前记录元数据；不广播消息，客户端随后用 WS 发 file 帧。

**下载 `/files/:id/content`**：

- 支持 GET/HEAD，用 `http.ServeContent` 提供 `Range`、`If-Range`、`If-Modified-Since`；`Last-Modified` 取文件就绪/登记时间。上传内容按记录 hash 打开 blob；linked 按记录路径打开。
- `http.ServeContent` 对非法 Range 会直接写 416 文本，不符合错误信封，所以 handler 先校验：单段 `bytes=a-b`、`bytes=a-`、`bytes=-n` 且范围可满足才带 `Range` 交给 `ServeContent`；语法错误或起始越界返回 416 `file_range_not_satisfiable`，带 `Content-Range: bytes */<size>` 和 JSON 错误信封。多段 Range（带逗号）被忽略，按整文件返回 200。
- 响应头：`Content-Type`（登记的 mime）、`Content-Disposition: attachment; filename="<ASCII 回退>"; filename*=UTF-8''<编码后的文件名>`、`X-Content-Type-Options: nosniff`、`Accept-Ranges: bytes`。名字取记录自己的 name，所以同一 blob 的多个秒传记录能各自按不同的下载文件名提供。
- 文件不存在、记录未就绪或 blob 被清空 → 404 `file_not_found`；`linked` 源文件已变化或删除 → 410 `file_gone`。

### 错误码

发布后不改（原 `file_quota_exceeded`、`file_too_large` 已随总配额和单文件上限移除）：

| code | HTTP | 场景 |
|---|---|---|
| `file_bad_request` | 400 | 名称、大小、mime、hash 或分片索引不合法 |
| `file_disk_full` | 507 | 文件目录所在盘可用空间不足 |
| `file_upload_not_found` | 404 | 上传记录不存在（重启、取消或已删除） |
| `file_chunk_size_mismatch` | 400 | 新分片请求体长度不对 |
| `file_incomplete` | 409 | complete 时分片不全或实际大小与声明不符 |
| `file_hash_mismatch` | 422 | complete 时服务端复算的内容 hash 与创建的 hash 不符 |
| `file_storage_failed` | 500 | 读写盘、promote 或清缓存失败 |
| `file_not_found` | 404 | 下载的记录不存在、未就绪或 blob 缺失 |
| `file_gone` | 410 | `linked` 源文件被移动或修改 |
| `file_range_not_satisfiable` | 416 | 下载的 Range 不合法或越界（带 `Content-Range`） |

旧的顺序上传错误码 `file_chunk_out_of_order`、`file_conflict` 已随乱序并发上传移除。

## WebSocket 文件消息

上行新增：

```json
{"type":"message","kind":"file","fileId":"<32 位十六进制记录 id>"}
```

- 只接受 `fileId`。`incomingFrame` 里的 `File *fileDTO` 和 `validFileURL` 删除，客户端提供 url、大小、名字的路径去掉。
- 服务端查记录：必须 `ready`。`fileId` 格式不对 → `chat_bad_message`；格式对但不存在或未就绪 → `chat_file_missing`。两种情况都回错误帧、连接不断。
- 同一个 ready `fileId` 可以重复发送，每次生成独立的消息 `id` 和 `ts`，不去重；多条同 `url` 的文件消息在前端共享同一个下载状态（按 `url` 索引）。

下行 file 帧沿用现有 `fileDTO`，`id`、`from`、`ts`、`url` 全部由服务端生成，`from` 取当前 WS 连接的身份：

```json
{
  "type": "message",
  "kind": "file",
  "id": "<服务端生成>",
  "from": {"id": "<连接身份>", "name": "<当前昵称>"},
  "file": {
    "name": "截图.png",
    "size": 184320,
    "mime": "image/png",
    "url": "http://192.168.1.10:12138/api/chat/files/<记录 id>/content"
  },
  "ts": 1765300000000
}
```

**URL 的主机**：不能用握手的 Host，Wails 窗口走回环，`127.0.0.1` 对别的设备不可达。依次尝试：

1. 通过 UDP dial（不发包）取默认路由出口的 IPv4；
2. 枚举非回环、非 169.254 的私有 IPv4；
3. 退回握手 Host 的主机名（只有本机可用）。

端口取握手 `Host` 里的端口，没有端口用 80。地址解析封装在 `internal/platform/localnet`，`api.Deps` 注入一个函数，测试可替换。多网卡时可能选中接收方不可达的地址，接收方下载失败后由气泡提示；第一版不做探测或重试。

## 浏览器发送：哈希、队列与续传

`frontend/src/lib/chat-upload.ts` 管理队列和任务；`chat-hash.ts` 调用 Web Worker。

### 计算哈希

- `chat-hash-plan.ts` 决定读取区间：≤32 MiB 按 4 MiB 读取块读完整文件；>32 MiB 按固定 4 MiB 采样块读第一块完整 4 MiB、每个中间块的头/中/尾 4 KiB、最后一块完整字节，并先 update 域名前缀和 size。`chat-hash-worker.ts` 在 Web Worker 里 `createSHA256()` 按区间 `arrayBuffer()`，用 `hash-wasm` 流式 update，最后 `digest('hex')` 回传 64 位 hash；出错回 `{type:"error", message}`。
- `hashFileSha256(file, {signal, onProgress})` 在主页创建 `new Worker(new URL(...), {type:'module'})`；外部 signal abort 时 `worker.terminate()` 并抛 `ApiError('aborted')`。`worker.onerror`、`postMessage` 失败和 worker 返回的 error 都 reject，调用方统一进入 failed 状态，不吞错。
- 进度按「已处理抽样字节 / 抽样总字节」映射回 `file.size` 上报 `{type:"progress", loaded, total}`，这样大文件只读 0.4% 时百分比也能从 0 走到 100；Worker 每 100ms 或读完时上报一次。
- 每次选择文件（包括刷新后重选、再次发送同一文件）都重新计算内容 hash，不按指纹缓存 hash。若哈希不符，`file_hash_mismatch` 会清掉 runtime.hash，重试时重新读取文件计算哈希。

### 服务端判定秒传与续传

- 每次选文件都先算内容 hash，然后 `POST /api/chat/files` `{name, size, mime, hash}`。这是 goseph `CheckFile` 的等价入口：**是否秒传、有没有可接续的上传会话、还缺哪些分片都由服务端回答**。
  - 响应 `state: "ready"` 说明服务端按 hash + size 查到了持久 blob，已新建 ready 记录 → 直接发 WS file 帧，不用 PUT 分片（秒传）。
  - 响应 `state: "uploading"` 带 `receivedChunks` → 只上传数组里没有的索引；服务端按 hash + size 复用已有的上传会话，或新建会话。
- 浏览器不保存 `uploadId`/hash 索引到 localStorage，也不根据 file name/size/lastModified 判断“同一个文件”。刷新后重选同文件同样重新算哈希，再通过 Create 拿到服务端仍活跃的上传会话的 `receivedChunks`；宿主重启后 Create 则命中持久 blob 的 ready 响应。
- 旧 build 留在 localStorage 的 `chat:upload:` 记录会在 chat-upload 模块加载时和每次选择文件时清理（只清这个前缀的键）；新流程不写 localStorage。
- 秒传和普通完成没有额外 UI 标记：任务很快消失，消息由服务端广播回显；秒传不会发生 PUT 分片。
- `uploadId` 只在 POST 响应后写入任务。POST create 不跟随取消信号，取消在请求途中只能等响应拿到 id 后马上 DELETE，避免漏删服务端记录。

### 多文件队列与分片并发

- 模块级队列：最多 3 个文件任务活跃（`FILE_CONCURRENCY = 3`），其余任务 `waiting`；活跃任务结束（成功、ready 或 failed）后逐出下一个。
- 每个上传中文件最多 4 个分片 worker 并发（`CHUNK_CONCURRENCY = 4`）从缺失索引里取片上传；单片失败会 abort 该任务的 controller 停止同文件其它在途分片，任务进入 `failed`。
- 分片用 XHR：`http-core.ts` 的 `putBlob(url, blob, {signal, timeoutMs, onProgress})` 在 `xhr.upload.onprogress` 回调已发字节，非 2xx 解析统一错误信封成 `ApiError`；`http.ts` 的 `putUploadBlob(path, blob, options)` 加 API 前缀。分片超时 120s，complete 超时 300s（服务端要复算内容 hash，大文件只读抽样区间），网络错误/超时/5xx 每片最多重试 3 次（退避 0.5 / 1 / 2 秒）。cancel abort 触发 `xhr.abort()`，抛 `ApiError('aborted')`。
- 进度：已确认分片的真实字节（最后一片按实际长度）+ 各在途分片的已发送字节，与 size 取 min；用 100ms 节流更新 `loaded`，片完成时立刻更新。哈希阶段 `loaded` 是已读字节。`finishing`/`ready` 时 `loaded = size`。多任务状态独立。
- 任务状态：`waiting`（排队）、`hashing`（读取中）、`uploading`（上传中）、`finishing`（校验中，complete 请求在途）、`ready`（文件已就绪但 WS 帧未发出，可重试）、`failed`（带原因，可重试）。成功后任务和运行时文件引用移除；失败/待发送保留文件和状态。
- 重试：failed → `waiting`（回队列）；已有 `uploadId` 时 `GET /api/chat/files/:id` 取当前已收分片（404 则 `uploadId` 置空，用已算的 runtime.hash 重新 POST；hash 已因 mismatch 清掉时先重算）；ready → 直接再 `sendChatFile(uploadId)`。成功发出帧后不自动重发（和文本消息断线不重发一致）。
- 取消：中止当前 controller 的所有请求、从队列移除、删任务；任务的 uploadId 一定是本次任务 POST 新建的记录，有就 `DELETE /api/chat/files/:id`。POST 在途取消时响应回来看 `runtime.cancelled` 并 DELETE 新记录。取消/删除请求失败只 `console.warn`，不重新显示已删任务。旧消息引用的是旧记录 id，每次重新选文件都会走 Create 新建记录，不会被取消删到。
- 哈希 `file_hash_mismatch`：清 runtime.hash、DELETE 当前记录、`uploadId` 置空，任务 failed；重试会重新算哈希并走正常创建。
- 同标签页多任务共享 `runtimes` map 和队列；切到别的工具页上传继续，逻辑和状态不依赖页面挂载。多标签页同文件不做协调。
- Wails 窗口仍走 `pickAndSendFile()`：`PickFile()` → `sendChatFile(id)`，不进入队列、不计算哈希；失败用 error toast。浏览器 file input 加 `multiple`，一次选多个文件全部入队。

## 接收方下载

### Wails 窗口

Wails 绑定（`internal/service`，不进 HTTP）：

```ts
PickFile(): PickedFile                        // 取消返回零值（id 为空）；失败 reject
StartDownload(url: string, name: string): DownloadStart
// 取消返回空 taskID；成功返回 {taskId, path}；失败 reject
FileCacheInfo(): FileCacheInfo                // {Used, Dir}
OpenFileCacheDir(): void                     // 调起系统文件管理器打开缓存目录
ClearFileCache(): number                     // 返回释放的字节数；失败 reject
```

- `PickFile` 打开 `app.Dialog.OpenFile()`（单选，不限定扩展名），`filepath.Base` 取名字，`stat` 取大小，mime 按扩展名猜（`mime.TypeByExtension`，取不到用 `application/octet-stream`），调用例登记 `linked` 文件，返回 `{id, name, size, mime}`。不设单文件大小上限。
- 两个方法都用 Go 的 `(结果, error)` 返回：用户取消是零值 + `nil` 错误；文件超限、`stat` 或登记失败、url 不合法、保存框出错返回 error，由 Wails 绑定变成前端 reject，调用方 toast 报错。取消和失败不能都塞进零值。
- `StartDownload` 校验 url 是 http(s)，打开 `app.Dialog.SaveFile()`（`SetFilename(name)`）。取消返回空 taskID。确认后启动下载任务，返回 `{taskId, path}`。
- 落盘路径由保存框决定，只经 Wails 绑定进入后端；HTTP 不暴露任何写本地文件的端点。

下载用例：

- 任务表在内存：`taskId` 16 字节随机十六进制，状态 `downloading`/`done`/`failed`，记录 `url`、`savePath`、`received`、`total`、错误原因。
- `.part` 文件是 `<savePath>.part`，同目录的 `<savePath>.part.meta` 记录来源 URL。只有 meta 匹配当前 URL 才把 `.part` 当作可续传；不匹配或缺少 meta 就从零重下并覆盖，避免把另一个文件的前缀拼进来。开始前它有可续传内容且长度小于远程总长时，发 `Range: bytes=<已有长度>-` 续传：响应 206 且起始偏移相符就追加，响应 200 就截断重写；响应 416 且已有长度等于远程总长时直接按完成处理。
- 远程总长取 `Content-Range` 的总长；总长是 `*`（或缺失）时用 `Content-Length` 加起始偏移推导。
- 同一 `savePath` 同时只允许一个下载任务；第二个任务返回 `ErrPathBusy`，Wails 绑定报错，前端 toast 提示「这个保存位置正在下载，等它结束再试」。任务结束或失败后释放路径。
- 下载用独立的 HTTP client：无总超时，设置连接和响应头超时；不复用播放列表那个 15 秒超时的 client。进程退出时取消所有任务。
- 每收一块写 `.part` 并更新 `received`。完成后 `Sync`、关闭、`os.Rename` 到最终路径（目标已存在时先删再 rename，Windows 不能覆盖重命名），成功后删除 meta。
- 失败保留 `.part` 和 meta，状态 `failed` 带可展示的原因。用户再次点下载、选同一路径后自动续传。
- 进度通过 Wails 事件 `chat:download` 推给前端，负载：

```json
{"url":"...","taskId":"...","state":"downloading","received":1048576,"total":8388608,"path":"","message":""}
```

`path` 只在完成时有值，`message` 只在失败时有值。进度最多每 100ms 发一次，`done`/`failed` 立即发。事件监听器由 `main.go` 组装时注入（调 `app.Event.Emit`），用例层不认识 Wails。前端在 `main.tsx` 启动时（`hasWails` 时才动态 import `@wailsio/runtime`）订阅一次 `Events.On('chat:download', ...)`，更新 `chat-file-store`；订阅早于任何下载任务，任务瞬间完成也不会漏事件。
- 不做进度轮询，不新增下载状态查询端点。应用重启后任务表为空，前端状态也在内存里清空。

### 浏览器

下载按钮是 `<a href={file.url} download={file.name}>`，交给浏览器原生下载，没有应用内进度。服务端 `Content-Disposition: attachment` 保证跨源也会触发下载。

## 界面

### 输入区与上传任务列表

- 输入行是 `[附件按钮][输入框][发送按钮]`。附件按钮用 `Paperclip` 图标，`Button variant="ghost" size="icon"`，`aria-label="发送文件"`；WS 不是 `open` 时禁用，Wails 选择对话框期间转圈禁用。已有上传任务不再禁用附件按钮（可以继续添加）。
- Wails 窗口点附件：`PickFile()` → 登记 → `sendChatFile(id)`，没有进度条；对话框取消无反应，登记失败或 `sendChatFile` 返回 false 时 `toast.add` 报错。
- 浏览器点附件：触发隐藏的 `<input type="file" id="chat-file-input" name="chat-files" multiple>`，选完对每个文件调用 `uploadChatFile(file)` 入队。
- 上传任务条放在状态行和输入行之间，只在有任务时显示，列表最多 `max-h-48` 滚动（避免多文件撑高输入区）。每行包含：文件名（截断带 title）、状态文案、`Progress`、取消按钮。等待中不显示进度条；读取中/上传中显示百分比 + `Progress`；校验中显示「校验中…」；`ready` 显示「待发送」和「重试」；`failed` 显示「上传失败」+ 错误文案 + 「重试」。错误就地显示，不弹 toast。成功后任务条消失，消息气泡由广播出现。
- 状态文案：`等待中` / `读取中 x%` / `上传中 x%` / `校验中…` / `待发送` / `上传失败`。`Progress` 使用 shadcn 原语和语义 token。
- 现有状态行、Enter 发送、IME 组字、字数统计保持不变。

### 设置：存储（仅 Wails）

- 设置注册 `存储` 分区（`HardDrive` 图标），`cache-section.tsx`，并标记 `wailsOnly: true`；`settingsSections` 在 `hasWails` 为假时把它过滤掉，所以浏览器页面没有这个分类，也没有「缓存由运行 Unfurl 的设备管理」占位文案。
- Wails 窗口显示 `已用 formatBytes(Used)`（加载时 skeleton）和等宽字体的缓存目录路径 `Dir`；提供「打开文件夹」（调 `OpenFileCacheDir`，调起系统文件管理器；调起中按钮转圈禁用）和「清空缓存」。
- 清空缓存时先内联确认（文案「清空后，已分享的文件将无法下载。」）与「取消」/「确认清空」，清空中按钮转圈禁用；完成后刷新用量。错误 toast 用 `errorMessage`。

### 文件气泡

- `messages.ts` 的分组可以混合 `text` 和 `file`，同发送者 5 分钟内合并的规则不变；文件消息独立成一条气泡，不并进文本气泡。
- 文件气泡：文件图标 + 文件名（溢出省略）+ 大小 + 操作区。大文件或长文件名不能撑破布局。
- 大小格式化纯函数（如 `1.2 MB`）。
- 操作区按环境分支：
  - 浏览器：下载链接 `<a>`。
  - Wails：`下载` 按钮；下载中显示 `Progress` 和百分比；完成显示「已保存」；失败显示错误小字和「重试」。
  - 自己发的文件也有下载按钮。
- 下载状态在 `chat-file-store` 里按 `file.url` 索引（多条同 URL 的消息共享一个状态）：`starting`（保存框和任务启动期间，按钮禁用）、`downloading`、`done`、`failed`。
- 气泡样式复用 `Bubble`（自己的 `default`，别人的 `muted`）和现有 token，不新建样式体系。
- 新增 shadcn `progress` 原语（`pnpm dlx shadcn@latest add progress`），颜色用语义类。

### 状态承载

- `frontend/src/lib/chat-file-store.ts`：zustand store，`uploads: UploadTask[]` 和按 url 索引的 `downloads`。`UploadTask` 有 `id`、`uploadId: string | null`、`name`、`size`、`mime`、`lastModified`、`state`、`loaded`、`error?`。组件只读，逻辑在 lib。
- 文件消息仍走 `chat-store` 的 entries；200 条截断不影响任务条。

## 分层与文件

Go：

- `internal/domain/chatfile`：ID（32 位 hex）、hash（64 位 hex）、名称、大小、mime 的校验和上传状态机，无 IO；`File` 带 `Hash`；`hash.go` 定义全量/抽样切换、抽样区间和 preamble。
- `internal/usecase/chatfile`：`Service`（创建/秒传、位图分片、共享会话和等待校验、complete 按大小复算内容 hash、缓存用量与清理、登记 linked、打开文件）和 `Downloader`（下载任务、Range 续传、进度回调）；只依赖 domain 和自己定义的接口。`BlobStore` 端口包含 staging 方法（`CreateUpload`/`WriteUploadAt`/`UploadSize`/`OpenUpload`/`PromoteUpload`/`DeleteUpload`）、blob 方法（`BlobSize`/`OpenBlob`/`BlobUsage`/`ClearBlobs`）和 linked 方法（`StatPath`/`OpenPath`/`FreeSpace`）。
- `internal/repo/filestore`：`blobs/` 持久内容、`staging/<instanceId>/` 暂存、`PromoteUpload`（同大小同 hash 去重）、`BlobUsage`/`ClearBlobs`、`RemoveOtherInstances` 清 legacy 目录、`RemoveInstance`；可用空间查询平台差异用 build tag。
- `internal/platform/localnet`：本机局域网 IPv4 解析。
- `api/chatfiles.go`：6 个端点、状态 DTO、错误码映射。
- `api/ws.go`：file 上行帧校验、拼 URL、广播。
- `api/adblock.go` 的 `Deps` 增加 `ChatFiles *chatfile.Service` 和本机地址函数；`api/router.go` 注册路由；`api/protocol_test.go` 登记端点和错误码（带动态 ID 的探针扩展准备步骤）。
- `internal/service/file.go`：`FileService`（带 `cacheDir`），`PickFile`、`StartDownload`、`FileCacheInfo`（含 `Dir`）、`OpenFileCacheDir`、`ClearFileCache`；对话框和事件负载 DTO。`internal/platform/openfolder`：macOS `open` / Windows `explorer.exe` 打开目录。
- `main.go`：装配 store、usecase、downloader、FileService；创建 `chatfile.New(fileStore)` 需处理 error；注入事件监听；端口绑定成功后清理其它实例 staging；退出时先取消下载再删除本实例 staging，保留 blobs。

前端：

- `frontend/src/lib/chat.ts`：`ChatHandle` 增加 `sendFile(fileId): boolean`。
- `frontend/src/lib/chat-session.ts`：导出 `sendChatFile(fileId)`。
- `frontend/src/lib/http-core.ts`：`fetchJSON`/`request` 支持外部 `signal`；新增 XHR `putBlob` 上传进度函数。
- `frontend/src/lib/http.ts`：`request` 透传 signal、timeout；`putUploadBlob`。
- `frontend/src/lib/chat-hash-plan.ts`：与 Go 一致的阈值/区间/preamble；`chat-hash.ts`、`chat-hash-worker.ts`：hash-wasm 流式 SHA-256 Worker。
- `frontend/src/lib/chat-upload.ts`：多文件队列、4 路分片并发、progress、重试、续传、服务端判定秒传、旧 localStorage 记录清理、取消。
- `frontend/src/lib/chat-download.ts`：Wails 下载（绑定调用、事件订阅、store 更新）。
- `frontend/src/lib/chat-file-store.ts`：上传任务列表和下载状态。
- `frontend/src/main.tsx`：启动时调用下载事件订阅（只在 Wails 里加载运行时）。
- `frontend/src/tools/chat/composer.tsx`：多选 input、上传任务列表、附件按钮。
- `frontend/src/tools/chat/file-bubble.tsx`：文件气泡。
- `frontend/src/tools/chat/message-list.tsx`、`messages.ts`、`messages.test.ts`：文件消息进分组。
- `frontend/src/components/ui/progress.tsx`：shadcn 原语。
- `frontend/src/components/settings/sections/cache-section.tsx`、`registry.tsx`：只在 Wails 显示的存储分区（过滤 `wailsOnly`），显示缓存目录、打开文件夹和清空缓存。
- bindings 由 wails3 重新生成 `fileservice.ts`/`models.ts`（含 FileCacheInfo.Dir、OpenFileCacheDir、ClearFileCache）。

绑定调用失败（对话框、登记、启动下载、清缓存抛错）由调用方 `toast.add` 报错，并把该 url 的 `starting` 状态复原；浏览器下载链接失败不归应用管。

## 测试

Go：

- domain：名称、大小、mime、分片边界（0 字节、整片、末片）、ValidHash；32 MiB 阈值、抽样区间顺序/边界、以 8 GiB 为例的抽样总量、preamble 与跨语言固定向量。
- usecase：创建/位图乱序并发写、重复片幂等、索引/长度错误、complete 幂等和等待、并发 complete 等待通道、SHA-256 不匹配拒绝、大文件抽样 hash 上传成功而全量 hash 被拒绝、staging 大小不符、共享上传会话与秒传、同内容去重、重启后持久秒传、无总配额限制时多个 8 GiB 上传可并存、超过旧 8 GiB 上限的上传可创建、磁盘不足且扣除 reservedBytes 的磁盘预留、空闲上传会话回收、24 小时闲置记录过期但 blob 保留、写失败不置位、取消最后记录清 staging、ready 记录取消保留 blob、缓存用量与清空、清除中 ErrCacheBusy、linked 登记校验和变化检测；Downloader 续传（206/200/416）、失败保留 `.part`、完成 rename、进度节流。
- api：真实 HTTP 走完整流程（hash 创建、乱序 204、状态 receivedChunks、complete 校验）；秒传记录的名字/下载链接；每种错误码和状态码；GET 状态；DELETE；下载 Range/HEAD/Content-Disposition/nosniff、非法 Range 返回 416 JSON 信封并带 `Content-Range`、多段 Range 返回 200；WS 合法 fileId、非法 fileId、未就绪、同一 fileId 连发两次生成两条独立消息；广播 file 帧字段、服务端生成的 from、回环 Host 时 URL 使用注入的局域网地址；协议测试登记全部新路由和错误码。

前端：

- `messages.test.ts`：文本和文件混合分组、时间分隔。
- `chat-upload.test.ts`：Worker 哈希 mock 的调用与进度状态；分片并发（3 路同时发出）；字节进度汇总；Create 响应 `receivedChunks` 只补缺失片；每次选文件（包括再次选同一文件）都重新哈希并 POST，秒传不 PUT；重试时上传记录 404，用已算哈希重新创建；多文件队列最多 3 个活跃；单片网络重试；不可重试失败后重试只补缺失片；取消中止分片并 DELETE；创建中取消后 DELETE 新记录；哈希不符清 hash 重算；WS 断开时 ready 重试补发；空文件；清理旧 `chat:upload:` 键且不使用旧记录；hash-wasm worker 结果由浏览器 E2E 校验。
- `chat-hash-plan.test.ts`：阈值、头尾整片/中间头中尾区间、preamble、与 Go 相同的固定向量。
- `chat-download.test.ts`、`http-core.test.ts`、`bytes.test.ts`、大小格式化。
- `pnpm typecheck`、`pnpm test`、`pnpm format`、`pnpm build`。

## 已确认的决定

1. 发送端分两条路径：Wails 零拷贝登记原路径，浏览器分片上传。Wails 窗口里没有「发送进度」。
2. 小文件（≤32 MiB）用全量 SHA-256；超过 32 MiB 用抽样 SHA-256（头尾完整 4 MiB 采样块 + 每个中间块的头/中/尾 4 KiB）做秒传，接受概率性误判换取速度。持久缓存跨重启保留，不设 TTL、不自动淘汰，不设总缓存配额，设置里提供清空入口。
3. 每个文件 4 路分片并发；多选文件时 3 个文件任务并行，其余排队；拖拽和粘贴不在这一版。
4. 不设单文件大小上限，也不设总缓存配额，只受磁盘可用空间限制；linked 文件同样不设上限；相同 hash+size 的活跃上传共享会话，但每条发送请求有自己的记录、名字和 mime。
5. 是否能秒传、还缺哪些分片完全由服务端按内容 hash 判定；每次选文件都重新算内容 hash 并 POST（不保存 localStorage 上传索引）。旧版的 `chat:upload:` 键在加载/选文件时清掉；刷新后要重新选同一文件才能续传，不做自动恢复。
6. 浏览器下载用原生；应用内下载进度只在 Wails 窗口，下载任务不支持取消（`chat:download` 事件和 `.part` 续传规则不变）。

## 验证结果

- Go：`go test ./...`、`go vet ./...`、`go test -race ./api ./internal/usecase/chatfile ./internal/repo/filedownload ./internal/repo/filestore ./internal/domain/chatfile` 全部通过。
- 前端：`pnpm typecheck`、`pnpm test`（122 个用例）、`pnpm format`、`pnpm build` 通过。
- 构建：`wails3 package`、`wails3 build GOOS=windows GOARCH=amd64` 通过，无构建告警。
- 浏览器双端实测（同一个 Chrome 的两个 origin：`127.0.0.1` 与 `localhost`，临时 Go 后端端口 12139）：
  - 设置：浏览器 `hasWails=false` 打开设置只有「外观」「资料」，没有「存储」；`filterSettingsSections` 的两种 `hasWails` 单测通过。
  - 16 MiB 分片：17 MiB 文件的 Create 响应为 `chunkSize: 16 MiB`、`chunks: 2`，资源计时里实际请求了 `chunks/0` 与 `chunks/1`，下载内容 SHA-256 一致；该文件的 hash 仍等于全量 SHA-256。
  - 抽样哈希：33,554,433 字节的 `byte(i % 251)` 文件在浏览器算出的 hash 是 Go 固定向量 `4eebd7dc…66bd`，complete 通过，下载文件的全量 SHA-256 与原文件一致。此前测量浏览器选择文件到发出 Create 请求约 35 ms（含输入调度，不是精确的哈希计时）。
  - 16 MiB 分片与设置改动前的新流程验证还覆盖过：刷新后重选同文件重新哈希并经服务端 `receivedChunks` 只补缺片；再次选同文件经服务端 `state:"ready"` 秒传、无 chunk PUT；多选 4 个 2 MiB 文件出现 3 活跃 + 1 等待；旧 `chat:upload:` 键在加载时清掉；375px 无横向溢出、取消后记录 404。改动只涉及常量、平台打开目录/设置展示和测试，相关单测与协议测试通过。
- 未实机验证：Wails 原生对话框 `PickFile`/`StartDownload` 的点击、`chat:download` 事件真实点击路径、设置里的缓存用量/清空/打开文件夹按钮在 Wails 窗口中的显示及实际调起 Finder/Explorer；这些由绑定生成、Go 用例、typecheck 和构建覆盖；Windows 实机未验证。
