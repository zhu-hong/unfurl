import { toast } from '@/components/ui/toast'
import {
	addUploadTask,
	patchUploadTask,
	removeUploadTask,
	useChatFileStore,
} from './chat-file-store'
import { hashFileSha256 } from './chat-hash'
import { sendChatFile } from './chat-session'
import { errorMessage } from './error-message'
import { ApiError, putUploadBlob, request } from './http'

const LEGACY_UPLOAD_PREFIX = 'chat:upload:'
// 同时活跃的文件任务数，以及每个文件同时上传的分片数。
const FILE_CONCURRENCY = 3
const CHUNK_CONCURRENCY = 4
// 每片失败后重试 3 次，退避依次 0.5、1、2 秒。
const RETRY_DELAYS_MS = [500, 1000, 2000]
// 16 MiB 分片在慢速网络上也要给够时间，不能被 35 秒默认超时掐断。
const CHUNK_TIMEOUT_MS = 120_000
// 服务端 complete 要复算内容 hash；大文件虽只读抽样区间，也给足时间。
const COMPLETE_TIMEOUT_MS = 300_000
const PROGRESS_INTERVAL_MS = 100
const HASH_PATTERN = /^[0-9a-f]{64}$/

type UploadStatus = {
	id: string
	name: string
	size: number
	mime: string
	hash: string
	state: 'uploading' | 'ready'
	chunks: number
	chunkSize: number
	receivedChunks: number[]
}

type TaskRuntime = {
	file: File
	hash?: string
	controller?: AbortController
	cancelled: boolean
}

const runtimes = new Map<string, TaskRuntime>()
let waitingQueue: string[] = []
let activeTasks = 0
let taskSeq = 0

// clearLegacyUploadRecords 清掉旧版本存在浏览器里的上传记录。现在是否秒传、
// 还缺哪些分片都由服务端按 hash 判定，浏览器不再保存上传索引。
function clearLegacyUploadRecords(): void {
	if (typeof window === 'undefined') {
		return
	}
	try {
		const keys: string[] = []
		for (let index = 0; index < localStorage.length; index += 1) {
			const key = localStorage.key(index)
			if (key?.startsWith(LEGACY_UPLOAD_PREFIX)) {
				keys.push(key)
			}
		}
		for (const key of keys) {
			localStorage.removeItem(key)
		}
	} catch (cause) {
		console.warn('chat: 清理旧上传记录失败', cause)
	}
}

clearLegacyUploadRecords()

// deleteUploadRecord 删除服务端的上传记录。失败只记录：调用方已经清掉界面，
// 残留会话会在宿主进程退出时清掉，已经完成的 blob 则保留在缓存里。
function deleteUploadRecord(uploadID: string): void {
	void request<undefined>(
		`/api/chat/files/${encodeURIComponent(uploadID)}`,
		{ method: 'DELETE' },
		{ silent: true },
	).catch((cause) => {
		console.warn('chat: 删除上传记录失败', cause)
	})
}

function getTask(id: string) {
	return useChatFileStore.getState().uploads.find((task) => task.id === id)
}

function patchTask(id: string, patch: Parameters<typeof patchUploadTask>[1]) {
	if (!getTask(id)) {
		return
	}
	patchUploadTask(id, patch)
}

// createProgressReporter 把高频进度回调压到每 100ms 一次，并保留最后一次的
// flush，避免进度条在任务结束时停在中途。
function createProgressReporter(update: (loaded: number) => void) {
	let last = 0
	let pending: number | null = null
	let timer: ReturnType<typeof setTimeout> | null = null
	const flushPending = () => {
		timer = null
		if (pending !== null) {
			update(pending)
			pending = null
			last = Date.now()
		}
	}
	return {
		report(loaded: number) {
			const now = Date.now()
			if (now - last >= PROGRESS_INTERVAL_MS) {
				pending = null
				if (timer !== null) {
					clearTimeout(timer)
					timer = null
				}
				update(loaded)
				last = now
				return
			}
			pending = loaded
			if (timer === null) {
				timer = setTimeout(flushPending, PROGRESS_INTERVAL_MS - (now - last))
			}
		},
		flush(loaded: number) {
			pending = null
			if (timer !== null) {
				clearTimeout(timer)
				timer = null
			}
			update(loaded)
			last = Date.now()
		},
		cancel() {
			if (timer !== null) {
				clearTimeout(timer)
				timer = null
			}
			pending = null
		},
	}
}

function abortedError(): ApiError {
	return new ApiError('aborted', '请求已取消')
}

function retryable(error: unknown): boolean {
	if (!(error instanceof ApiError)) {
		return false
	}
	return (
		error.code === 'timeout' ||
		error.code === 'network_error' ||
		(error.status ?? 0) >= 500
	)
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(abortedError())
			return
		}
		let timer: ReturnType<typeof setTimeout>
		const onAbort = () => {
			clearTimeout(timer)
			reject(abortedError())
		}
		timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort)
			resolve()
		}, ms)
		signal.addEventListener('abort', onAbort, { once: true })
	})
}

async function putChunkWithRetry(
	uploadID: string,
	index: number,
	chunk: Blob,
	signal: AbortSignal,
	onProgress: (loaded: number) => void,
): Promise<void> {
	let attempt = 0
	while (true) {
		if (signal.aborted) {
			throw abortedError()
		}
		try {
			await putUploadBlob(
				`/api/chat/files/${encodeURIComponent(uploadID)}/chunks/${index}`,
				chunk,
				{ signal, timeoutMs: CHUNK_TIMEOUT_MS, onProgress },
			)
			return
		} catch (cause) {
			if (signal.aborted) {
				throw abortedError()
			}
			if (!retryable(cause) || attempt >= RETRY_DELAYS_MS.length) {
				throw cause
			}
			await wait(RETRY_DELAYS_MS[attempt], signal)
			attempt += 1
		}
	}
}

// uploadChunks 并发上传所有缺失分片。已确认的分片加上在途分片已发送字节就是
// 当前进度；任意一片最终失败会中止其它在途请求，任务进入 failed 可重试。
async function uploadChunks(
	id: string,
	runtime: TaskRuntime,
	status: UploadStatus,
	signal: AbortSignal,
): Promise<void> {
	const file = runtime.file
	const size = file.size
	const chunkSize = status.chunkSize
	if (!(chunkSize > 0)) {
		throw new Error('服务端分片大小不合法')
	}
	const chunks = status.chunks
	const confirmed = new Set<number>()
	for (const index of status.receivedChunks) {
		if (Number.isInteger(index) && index >= 0 && index < chunks) {
			confirmed.add(index)
		}
	}
	const lengthOf = (index: number) =>
		Math.min(chunkSize, size - index * chunkSize)
	const confirmedBytes = () => {
		let total = 0
		for (const index of confirmed) {
			total += lengthOf(index)
		}
		return total
	}
	const inFlight = new Map<number, number>()
	const reporter = createProgressReporter((loaded) => patchTask(id, { loaded }))
	const totalLoaded = () => {
		let total = confirmedBytes()
		for (const loaded of inFlight.values()) {
			total += loaded
		}
		return Math.min(size, total)
	}

	patchTask(id, {
		state: 'uploading',
		loaded: totalLoaded(),
		error: undefined,
	})
	const missing: number[] = []
	for (let index = 0; index < chunks; index += 1) {
		if (!confirmed.has(index)) {
			missing.push(index)
		}
	}
	if (missing.length === 0) {
		reporter.flush(totalLoaded())
		reporter.cancel()
		return
	}

	let cursor = 0
	const worker = async () => {
		while (true) {
			if (signal.aborted) {
				throw abortedError()
			}
			const index = missing[cursor]
			cursor += 1
			if (index === undefined) {
				return
			}
			const start = index * chunkSize
			const chunk = file.slice(start, Math.min(size, start + chunkSize))
			inFlight.set(index, 0)
			await putChunkWithRetry(status.id, index, chunk, signal, (loaded) => {
				inFlight.set(index, Math.min(loaded, lengthOf(index)))
				reporter.report(totalLoaded())
			})
			confirmed.add(index)
			inFlight.delete(index)
			reporter.flush(totalLoaded())
		}
	}
	const workers = Array.from(
		{ length: Math.min(CHUNK_CONCURRENCY, missing.length) },
		() => worker(),
	)
	try {
		await Promise.all(workers)
	} catch (cause) {
		// 让同文件的其它分片立刻停下；runtime.cancelled 才代表用户取消。
		runtime.controller?.abort()
		throw cause
	} finally {
		reporter.cancel()
	}
}

function finishTask(id: string, runtime: TaskRuntime, uploadID: string): void {
	if (runtime.cancelled) {
		return
	}
	patchTask(id, { state: 'finishing', loaded: runtime.file.size })
	if (!sendChatFile(uploadID)) {
		// 文件已就绪，但 WS 帧没有发出：停在待发送，重试时补发。
		patchTask(id, { state: 'ready' })
		return
	}
	runtimes.delete(id)
	removeUploadTask(id)
}

async function completeTask(
	id: string,
	runtime: TaskRuntime,
	uploadID: string,
	signal: AbortSignal,
): Promise<void> {
	patchTask(id, { state: 'finishing', loaded: runtime.file.size })
	await request<unknown>(
		`/api/chat/files/${encodeURIComponent(uploadID)}/complete`,
		{ method: 'POST' },
		{ silent: true, signal, timeoutMs: COMPLETE_TIMEOUT_MS },
	)
	if (runtime.cancelled) {
		return
	}
	finishTask(id, runtime, uploadID)
}

async function runTask(id: string): Promise<void> {
	const task = getTask(id)
	const runtime = runtimes.get(id)
	if (!task || !runtime) {
		return
	}
	const controller = new AbortController()
	runtime.controller = controller
	const signal = controller.signal
	const file = runtime.file
	let hash = runtime.hash
	let uploadID = task.uploadId ?? null
	if (hash) {
		runtime.hash = hash
	}

	try {
		if (uploadID) {
			patchTask(id, {
				uploadId: uploadID,
				state: 'uploading',
				loaded: 0,
				error: undefined,
			})
			let status: UploadStatus | null = null
			try {
				status = await request<UploadStatus>(
					`/api/chat/files/${encodeURIComponent(uploadID)}`,
					undefined,
					{ silent: true, signal },
				)
			} catch (cause) {
				if (runtime.cancelled) {
					return
				}
				if (
					cause instanceof ApiError &&
					cause.code === 'file_upload_not_found'
				) {
					uploadID = null
					patchTask(id, { uploadId: null })
				} else {
					throw cause
				}
			}
			if (runtime.cancelled) {
				return
			}
			if (status) {
				if (!hash && HASH_PATTERN.test(status.hash)) {
					hash = status.hash
					runtime.hash = hash
				}
				if (status.state === 'ready') {
					finishTask(id, runtime, status.id)
					return
				}
				if (!hash) {
					throw new Error('上传记录缺少文件校验值，请重试')
				}
				await uploadChunks(id, runtime, status, signal)
				if (runtime.cancelled) {
					return
				}
				await completeTask(id, runtime, status.id, signal)
				return
			}
		}

		if (!hash) {
			patchTask(id, { state: 'hashing', loaded: 0, error: undefined })
			const reporter = createProgressReporter((loaded) =>
				patchTask(id, { loaded }),
			)
			try {
				hash = await hashFileSha256(file, {
					signal,
					onProgress: (loaded) => reporter.report(loaded),
				})
			} finally {
				reporter.cancel()
			}
			if (runtime.cancelled) {
				return
			}
			runtime.hash = hash
		}

		patchTask(id, { state: 'uploading', loaded: 0, error: undefined })
		// 创建请求不跟随取消信号：取消发生在请求途中时，等响应拿到 id 后立刻删掉。
		const created = await request<UploadStatus>(
			'/api/chat/files',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					name: file.name,
					size: file.size,
					mime: file.type,
					hash,
				}),
			},
			{ silent: true },
		)
		if (runtime.cancelled) {
			deleteUploadRecord(created.id)
			return
		}
		uploadID = created.id
		runtime.hash = hash
		patchTask(id, { uploadId: created.id })
		if (created.state === 'ready') {
			finishTask(id, runtime, created.id)
			return
		}
		await uploadChunks(id, runtime, created, signal)
		if (runtime.cancelled) {
			return
		}
		await completeTask(id, runtime, created.id, signal)
	} catch (cause) {
		if (runtime.cancelled) {
			return
		}
		if (cause instanceof ApiError && cause.code === 'file_hash_mismatch') {
			// 文件在上传途中变了：删掉这次会话，重试时重新读取文件计算哈希。
			runtime.hash = undefined
			if (uploadID) {
				deleteUploadRecord(uploadID)
			}
			patchTask(id, { uploadId: null })
		}
		console.warn('chat: 上传任务失败', cause)
		patchTask(id, { state: 'failed', error: errorMessage(cause) })
	} finally {
		if (runtime.controller === controller) {
			runtime.controller = undefined
		}
	}
}

function pump(): void {
	while (activeTasks < FILE_CONCURRENCY && waitingQueue.length > 0) {
		const id = waitingQueue.shift()
		if (!id) {
			break
		}
		const task = getTask(id)
		const runtime = runtimes.get(id)
		if (!task || !runtime || task.state !== 'waiting') {
			continue
		}
		activeTasks += 1
		void runTask(id)
			.catch((cause) => {
				console.error('chat: 上传任务异常', cause)
				if (!runtime.cancelled) {
					patchTask(id, { state: 'failed', error: errorMessage(cause) })
				}
			})
			.finally(() => {
				activeTasks -= 1
				pump()
			})
	}
}

// uploadChatFile 把文件加入上传队列并返回任务 id。同时最多三个文件任务活跃，
// 每个文件同时上传四个分片。
export function uploadChatFile(file: File): string {
	clearLegacyUploadRecords()
	taskSeq += 1
	const id = `upload-${Date.now()}-${taskSeq}`
	runtimes.set(id, { file, cancelled: false })
	addUploadTask({
		id,
		uploadId: null,
		name: file.name,
		size: file.size,
		mime: file.type,
		lastModified: file.lastModified,
		state: 'waiting',
		loaded: 0,
	})
	waitingQueue.push(id)
	pump()
	return id
}

// retryChatUpload 重试失败任务，或补发已经就绪但 WS 未发出的文件消息。
export function retryChatUpload(id: string): void {
	const task = getTask(id)
	if (!task) {
		return
	}
	if (task.state === 'ready') {
		if (task.uploadId && sendChatFile(task.uploadId)) {
			runtimes.delete(id)
			removeUploadTask(id)
		}
		return
	}
	if (task.state !== 'failed') {
		return
	}
	const runtime = runtimes.get(id)
	if (!runtime || runtime.controller) {
		return
	}
	runtime.cancelled = false
	patchTask(id, { state: 'waiting', loaded: 0, error: undefined })
	waitingQueue.push(id)
	pump()
}

// cancelChatUpload 取消/放弃一个上传任务：中止在途请求并删本次服务端记录。
export function cancelChatUpload(id: string): void {
	const task = getTask(id)
	if (!task) {
		return
	}
	const runtime = runtimes.get(id)
	const uploadID = task.uploadId
	if (runtime) {
		runtime.cancelled = true
		runtime.controller?.abort()
	}
	waitingQueue = waitingQueue.filter((queued) => queued !== id)
	runtimes.delete(id)
	removeUploadTask(id)
	if (uploadID) {
		deleteUploadRecord(uploadID)
	}
	pump()
}

// pickAndSendFile 只在 Wails 窗口里可用：原生对话框登记原路径，再发 fileId。
export async function pickAndSendFile(): Promise<void> {
	if (typeof hasWails === 'undefined' || !hasWails) {
		return
	}
	try {
		const { PickFile } = await import(
			'../../bindings/local/unfurl/internal/service/fileservice'
		)
		const picked = await PickFile()
		if (!picked.ID) {
			return
		}
		if (!sendChatFile(picked.ID)) {
			toast.add({ type: 'error', title: '文件未发送：连接已断开' })
		}
	} catch (cause) {
		console.error('chat: 选择文件失败', cause)
		toast.add({ type: 'error', title: errorMessage(cause) })
	}
}
