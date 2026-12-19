import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './http-core'

const { requestMock, putUploadBlobMock, sendChatFileMock, hashFileMock } =
	vi.hoisted(() => ({
		requestMock: vi.fn(),
		putUploadBlobMock: vi.fn(),
		sendChatFileMock: vi.fn(),
		hashFileMock: vi.fn(),
	}))

vi.mock('./http', async () => {
	const { ApiError } = await import('./http-core')
	return {
		ApiError,
		request: (...args: unknown[]) => requestMock(...args),
		putUploadBlob: (...args: unknown[]) => putUploadBlobMock(...args),
	}
})
vi.mock('./chat-session', () => ({
	sendChatFile: (...args: unknown[]) => sendChatFileMock(...args),
}))
vi.mock('./chat-hash', () => ({
	hashFileSha256: (...args: unknown[]) => hashFileMock(...args),
}))
vi.mock('@/components/ui/toast', () => ({
	toast: { add: vi.fn() },
}))

import { useChatFileStore } from './chat-file-store'
import {
	cancelChatUpload,
	retryChatUpload,
	uploadChatFile,
} from './chat-upload'

type CallOptions = {
	silent?: boolean
	signal?: AbortSignal
	timeoutMs?: number
}
type RequestHandler = (
	path: string,
	init?: RequestInit,
	options?: CallOptions,
) => Promise<unknown> | unknown
type PutOptions = {
	signal?: AbortSignal
	timeoutMs?: number
	onProgress?: (loaded: number, total: number) => void
}
type PutHandler = (
	path: string,
	blob: Blob,
	options?: PutOptions,
) => Promise<void> | void

type Status = {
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

const ID = 'a'.repeat(32)
const NEW_ID = 'b'.repeat(32)
const READY_ID = 'c'.repeat(32)
const HASH = 'a'.repeat(64)
const HASH_TWO = 'b'.repeat(64)
const SIZE = 12
const CHUNK_SIZE = 4
const LAST_MODIFIED = 17_000_000_000

function mockRequest(handler: RequestHandler): void {
	requestMock.mockImplementation(
		async (path: string, init?: RequestInit, options?: CallOptions) =>
			handler(path, init, options),
	)
}

function mockPut(handler: PutHandler): void {
	putUploadBlobMock.mockImplementation(
		async (path: string, blob: Blob, options?: PutOptions) =>
			handler(path, blob, options),
	)
}

function installStorage(
	initial: Record<string, string> = {},
): Map<string, string> {
	const data = new Map(Object.entries(initial))
	vi.stubGlobal('window', {})
	vi.stubGlobal('localStorage', {
		get length() {
			return data.size
		},
		key: (index: number) => Array.from(data.keys())[index] ?? null,
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value)
		},
		removeItem: (key: string) => {
			data.delete(key)
		},
	})
	return data
}

function makeFile(
	name = 'a.bin',
	content = '0123456789ab',
	lastModified = LAST_MODIFIED,
): File {
	return new File([content], name, {
		type: 'application/octet-stream',
		lastModified,
	})
}

async function waitFor(check: () => boolean, timeout = 4000): Promise<void> {
	const started = Date.now()
	while (Date.now() - started < timeout) {
		if (check()) {
			return
		}
		await new Promise((resolve) => setTimeout(resolve, 5))
	}
	throw new Error('等待条件超时')
}

function uploadingStatus(overrides: Partial<Status> = {}): Status {
	return {
		id: ID,
		name: 'a.bin',
		size: SIZE,
		mime: 'application/octet-stream',
		hash: HASH,
		state: 'uploading',
		chunks: 3,
		chunkSize: CHUNK_SIZE,
		receivedChunks: [],
		...overrides,
	}
}

function completeMeta(id: string) {
	return { id, name: 'a.bin', size: SIZE, mime: 'application/octet-stream' }
}

function defaultRequestHandler(
	overrides: Partial<Record<string, RequestHandler>> = {},
) {
	return async (path: string, init?: RequestInit, options?: CallOptions) => {
		const method = init?.method ?? 'GET'
		const key = `${method} ${path}`
		const override = overrides[key]
		if (override) {
			return override(path, init, options)
		}
		if (path === '/api/chat/files' && method === 'POST') {
			return uploadingStatus()
		}
		if (path.endsWith('/complete') && method === 'POST') {
			return completeMeta(ID)
		}
		if (method === 'DELETE') {
			return undefined
		}
		throw new Error(`unexpected request ${key}`)
	}
}

function chunkIndex(path: string): number {
	const match = path.match(/\/chunks\/(\d+)$/)
	if (!match) {
		throw new Error(`not a chunk path: ${path}`)
	}
	return Number(match[1])
}

describe('chat-upload', () => {
	beforeEach(() => {
		useChatFileStore.setState({ uploads: [], downloads: {} })
		requestMock.mockReset()
		putUploadBlobMock.mockReset()
		sendChatFileMock.mockReset()
		hashFileMock.mockReset()
		sendChatFileMock.mockReturnValue(true)
		hashFileMock.mockResolvedValue(HASH)
		mockPut(async () => {})
		mockRequest(defaultRequestHandler())
	})
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('计算哈希后并发上传分片，进度汇总并完成', async () => {
		const storage = installStorage()
		const states: string[] = []
		const unsubscribe = useChatFileStore.subscribe((state) => {
			for (const upload of state.uploads) {
				const label = `${upload.state}:${upload.loaded}`
				if (states[states.length - 1] !== label) {
					states.push(label)
				}
			}
		})
		hashFileMock.mockImplementation(
			async (
				_file: File,
				options?: { onProgress?: (loaded: number, total: number) => void },
			) => {
				options?.onProgress?.(6, SIZE)
				return HASH
			},
		)
		let createBody: Record<string, unknown> | null = null
		let completePath = ''
		mockRequest(async (path, init) => {
			const method = init?.method ?? 'GET'
			if (path === '/api/chat/files' && method === 'POST') {
				createBody = JSON.parse(String(init?.body)) as Record<string, unknown>
				return uploadingStatus()
			}
			if (path.endsWith('/complete') && method === 'POST') {
				completePath = path
				return completeMeta(ID)
			}
			throw new Error(`unexpected ${method} ${path}`)
		})
		const started: number[] = []
		const pending = new Map<
			number,
			{
				resolve: () => void
				onProgress: (loaded: number, total: number) => void
			}
		>()
		mockPut(
			(path, _blob, options) =>
				new Promise((resolve) => {
					const index = chunkIndex(path)
					started.push(index)
					pending.set(index, {
						resolve,
						onProgress: (loaded, total) => options?.onProgress?.(loaded, total),
					})
				}),
		)

		const file = makeFile()
		const id = uploadChatFile(file)
		await waitFor(() => started.length === 3)

		// All three chunks start before any of them finishes.
		expect([...started].sort()).toEqual([0, 1, 2])
		pending.get(0)?.onProgress(2, 4)
		await waitFor(
			() =>
				useChatFileStore.getState().uploads.find((task) => task.id === id)
					?.loaded === 2,
		)
		pending.get(1)?.resolve()
		await waitFor(
			() =>
				useChatFileStore.getState().uploads.find((task) => task.id === id)
					?.loaded === 6,
		)
		pending.get(0)?.resolve()
		await waitFor(
			() =>
				useChatFileStore.getState().uploads.find((task) => task.id === id)
					?.loaded === 8,
		)
		pending.get(2)?.resolve()

		await waitFor(() => useChatFileStore.getState().uploads.length === 0)
		unsubscribe()

		expect(createBody).toMatchObject({
			name: 'a.bin',
			size: SIZE,
			mime: 'application/octet-stream',
			hash: HASH,
		})
		expect(completePath).toBe(`/api/chat/files/${ID}/complete`)
		expect(sendChatFileMock).toHaveBeenCalledWith(ID)
		expect(states.some((state) => state.startsWith('waiting:'))).toBe(true)
		expect(states.some((state) => state.startsWith('hashing:'))).toBe(true)
		expect(states.some((state) => state.startsWith('uploading:'))).toBe(true)
		expect(states.some((state) => state.startsWith('finishing:'))).toBe(true)
		expect(storage.size).toBe(0)
	})

	it('刷新后重选同一文件会重新哈希，由服务端返回缺失分片', async () => {
		const storage = installStorage()
		const file = makeFile()
		mockRequest(
			defaultRequestHandler({
				'POST /api/chat/files': () => uploadingStatus({ receivedChunks: [2] }),
			}),
		)
		const putIndexes: number[] = []
		mockPut((path) => {
			putIndexes.push(chunkIndex(path))
		})

		uploadChatFile(file)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)

		expect(hashFileMock).toHaveBeenCalledTimes(1)
		expect(putIndexes.sort()).toEqual([0, 1])
		expect(sendChatFileMock).toHaveBeenCalledWith(ID)
		expect(storage.size).toBe(0)
	})

	it('服务端已有相同内容时秒传，不上传分片', async () => {
		const storage = installStorage()
		const file = makeFile()
		hashFileMock.mockResolvedValue(HASH_TWO)
		mockRequest(
			defaultRequestHandler({
				'POST /api/chat/files': () =>
					uploadingStatus({
						id: READY_ID,
						hash: HASH_TWO,
						state: 'ready',
						receivedChunks: [0, 1, 2],
					}),
			}),
		)

		uploadChatFile(file)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)

		expect(putUploadBlobMock).not.toHaveBeenCalled()
		expect(sendChatFileMock).toHaveBeenCalledWith(READY_ID)
		expect(hashFileMock).toHaveBeenCalledTimes(1)
		expect(storage.size).toBe(0)
	})

	it('多文件队列最多三个任务活跃，其余等待', async () => {
		const files = [0, 1, 2, 3].map((index) =>
			makeFile(`f${index}.bin`, `0123456789ab`),
		)
		const resolvers = new Map<string, (hash: string) => void>()
		hashFileMock.mockImplementation(
			(file: File) =>
				new Promise<string>((resolve) => {
					resolvers.set(file.name, resolve)
				}),
		)
		mockRequest(
			defaultRequestHandler({
				'POST /api/chat/files': (_path, init) => {
					const body = JSON.parse(String(init?.body)) as {
						name: string
						hash: string
					}
					return uploadingStatus({
						id: body.name === 'f0.bin' ? ID : `id-${body.name}`,
						name: body.name,
						state: 'ready',
						hash: body.hash,
						receivedChunks: [0, 1, 2],
					})
				},
			}),
		)

		const ids = files.map((file) => uploadChatFile(file))
		await waitFor(() => hashFileMock.mock.calls.length === 3)
		const before = useChatFileStore.getState().uploads
		expect(before.filter((task) => task.state === 'hashing')).toHaveLength(3)
		expect(before.filter((task) => task.state === 'waiting')).toHaveLength(1)
		expect(before.find((task) => task.state === 'waiting')?.id).toBe(ids[3])

		resolvers.get('f0.bin')?.(HASH)
		resolvers.get('f1.bin')?.(HASH)
		resolvers.get('f2.bin')?.(HASH)
		await waitFor(() => hashFileMock.mock.calls.length === 4)
		resolvers.get('f3.bin')?.(HASH)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)
		expect(sendChatFileMock).toHaveBeenCalledTimes(4)
	})

	it('单片网络失败自动重试后成功', async () => {
		const file = makeFile('retry.bin', '0123456789ab')
		const attempts = new Map<number, number>()
		mockPut(async (path) => {
			const index = chunkIndex(path)
			const count = (attempts.get(index) ?? 0) + 1
			attempts.set(index, count)
			if (index === 0 && count === 1) {
				throw new ApiError('network_error', '网络请求失败')
			}
		})

		uploadChatFile(file)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0, 4000)

		expect(attempts.get(0)).toBe(2)
		expect(sendChatFileMock).toHaveBeenCalledWith(ID)
	}, 8000)

	it('不可重试错误让任务失败，重试时只补缺失分片', async () => {
		const file = makeFile('resume.bin', '0123456789ab')
		let acceptAll = false
		let completeCalls = 0
		mockRequest(async (path, init) => {
			const method = init?.method ?? 'GET'
			if (path === '/api/chat/files' && method === 'POST') {
				return uploadingStatus({
					id: 'resume-id',
					chunks: 3,
					chunkSize: CHUNK_SIZE,
				})
			}
			if (method === 'GET' && path === '/api/chat/files/resume-id') {
				return uploadingStatus({
					id: 'resume-id',
					chunks: 3,
					chunkSize: CHUNK_SIZE,
					receivedChunks: [0],
				})
			}
			if (path.endsWith('/complete') && method === 'POST') {
				completeCalls += 1
				return completeMeta('resume-id')
			}
			if (method === 'DELETE') {
				return undefined
			}
			throw new Error(`unexpected ${method} ${path}`)
		})
		mockPut((path, _blob, options) => {
			const index = chunkIndex(path)
			if (acceptAll) {
				return
			}
			if (index === 0) {
				return
			}
			if (index === 1) {
				throw new ApiError('file_chunk_size_mismatch', '分片大小不对', 400)
			}
			return new Promise((_resolve, reject) => {
				options?.signal?.addEventListener('abort', () => {
					reject(new ApiError('aborted', '请求已取消'))
				})
			})
		})

		const taskId = uploadChatFile(file)
		await waitFor(
			() =>
				useChatFileStore.getState().uploads.find((task) => task.id === taskId)
					?.state === 'failed',
		)
		const failed = useChatFileStore.getState().uploads[0]
		expect(failed?.error).toBe('分片大小不对')
		expect(failed?.uploadId).toBe('resume-id')
		expect(sendChatFileMock).not.toHaveBeenCalled()
		expect(completeCalls).toBe(0)

		acceptAll = true
		const retried: number[] = []
		mockPut((path) => {
			retried.push(chunkIndex(path))
		})
		retryChatUpload(taskId)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)

		expect(retried.sort()).toEqual([1, 2])
		expect(completeCalls).toBe(1)
		expect(sendChatFileMock).toHaveBeenCalledWith('resume-id')
	})

	it('重试时上传记录已不在，会用已算哈希重新 POST', async () => {
		const storage = installStorage()
		const file = makeFile('gone.bin', '0123456789ab')
		let createCalls = 0
		let completeCalls = 0
		mockRequest(async (path, init) => {
			const method = init?.method ?? 'GET'
			if (path === '/api/chat/files' && method === 'POST') {
				createCalls += 1
				return uploadingStatus({
					id: createCalls === 1 ? ID : NEW_ID,
					name: file.name,
					chunks: 3,
					chunkSize: CHUNK_SIZE,
				})
			}
			if (method === 'GET' && path === `/api/chat/files/${ID}`) {
				throw new ApiError('file_upload_not_found', '上传记录不存在', 404)
			}
			if (path.endsWith('/complete') && method === 'POST') {
				completeCalls += 1
				if (completeCalls === 1) {
					throw new ApiError('file_storage_failed', '写盘失败', 500)
				}
				return completeMeta(NEW_ID)
			}
			if (method === 'DELETE') {
				return undefined
			}
			throw new Error(`unexpected ${method} ${path}`)
		})

		const taskId = uploadChatFile(file)
		await waitFor(
			() =>
				useChatFileStore.getState().uploads.find((task) => task.id === taskId)
					?.state === 'failed',
		)
		expect(useChatFileStore.getState().uploads[0]?.uploadId).toBe(ID)
		expect(hashFileMock).toHaveBeenCalledTimes(1)

		retryChatUpload(taskId)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)

		expect(createCalls).toBe(2)
		expect(hashFileMock).toHaveBeenCalledTimes(1)
		expect(sendChatFileMock).toHaveBeenCalledWith(NEW_ID)
		expect(storage.size).toBe(0)
	})

	it('取消上传中止分片并发送 DELETE', async () => {
		const file = makeFile()
		let deletePath = ''
		mockRequest(async (path, init) => {
			const method = init?.method ?? 'GET'
			if (path === '/api/chat/files' && method === 'POST') {
				return uploadingStatus()
			}
			if (method === 'DELETE') {
				deletePath = path
				return undefined
			}
			throw new Error(`unexpected ${method} ${path}`)
		})
		const started: number[] = []
		let aborted = 0
		mockPut(
			(path, _blob, options) =>
				new Promise((_resolve, reject) => {
					started.push(chunkIndex(path))
					options?.signal?.addEventListener('abort', () => {
						aborted += 1
						reject(new ApiError('aborted', '请求已取消'))
					})
				}),
		)

		const taskId = uploadChatFile(file)
		await waitFor(() => started.length === 3)
		cancelChatUpload(taskId)
		await waitFor(() => aborted === 3)
		await waitFor(() => deletePath !== '')

		expect(useChatFileStore.getState().uploads).toHaveLength(0)
		expect(deletePath).toBe(`/api/chat/files/${ID}`)
		expect(sendChatFileMock).not.toHaveBeenCalled()
	})

	it('创建请求进行中取消，响应到达后删除服务端记录', async () => {
		const file = makeFile()
		let createStarted = false
		let resolveCreate: (value: Status) => void = () => {}
		const createResponse = new Promise<Status>((resolve) => {
			resolveCreate = resolve
		})
		let deletePath = ''
		mockRequest(async (path, init) => {
			const method = init?.method ?? 'GET'
			if (path === '/api/chat/files' && method === 'POST') {
				createStarted = true
				return createResponse
			}
			if (method === 'DELETE') {
				deletePath = path
				return undefined
			}
			throw new Error(`unexpected ${method} ${path}`)
		})

		const taskId = uploadChatFile(file)
		await waitFor(() => createStarted)
		cancelChatUpload(taskId)
		expect(useChatFileStore.getState().uploads).toHaveLength(0)
		resolveCreate(uploadingStatus())
		await waitFor(() => deletePath !== '')

		expect(deletePath).toBe(`/api/chat/files/${ID}`)
		expect(putUploadBlobMock).not.toHaveBeenCalled()
		expect(sendChatFileMock).not.toHaveBeenCalled()
	})

	it('哈希校验失败后会删除旧会话，重试时重新计算哈希', async () => {
		const file = makeFile('mismatch.bin', '0123456789ab')
		const createdIDs = [ID, NEW_ID]
		let completes = 0
		mockRequest(async (path, init) => {
			const method = init?.method ?? 'GET'
			if (path === '/api/chat/files' && method === 'POST') {
				const id = createdIDs.shift() ?? NEW_ID
				return uploadingStatus({ id, chunks: 3, chunkSize: CHUNK_SIZE })
			}
			if (path.endsWith('/complete') && method === 'POST') {
				completes += 1
				if (completes === 1) {
					throw new ApiError('file_hash_mismatch', '文件校验失败，请重试', 422)
				}
				return completeMeta(NEW_ID)
			}
			if (method === 'DELETE') {
				return undefined
			}
			throw new Error(`unexpected ${method} ${path}`)
		})

		const taskId = uploadChatFile(file)
		await waitFor(
			() =>
				useChatFileStore.getState().uploads.find((task) => task.id === taskId)
					?.state === 'failed',
		)
		expect(useChatFileStore.getState().uploads[0]?.error).toBe(
			'文件校验失败，请重试',
		)
		expect(requestMock).toHaveBeenCalledWith(
			`/api/chat/files/${ID}`,
			{ method: 'DELETE' },
			{ silent: true },
		)
		expect(hashFileMock).toHaveBeenCalledTimes(1)

		retryChatUpload(taskId)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)
		expect(hashFileMock).toHaveBeenCalledTimes(2)
		expect(sendChatFileMock).toHaveBeenCalledWith(NEW_ID)
	})

	it('上传完成但 WS 断开时停在待发送，重试补发后移除任务', async () => {
		const file = makeFile()
		sendChatFileMock.mockReturnValue(false)
		const taskId = uploadChatFile(file)
		await waitFor(
			() =>
				useChatFileStore.getState().uploads.find((task) => task.id === taskId)
					?.state === 'ready',
		)

		sendChatFileMock.mockReturnValue(true)
		retryChatUpload(taskId)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)
		expect(sendChatFileMock).toHaveBeenCalledTimes(2)
	})

	it('空文件不上传分片，只创建并完成', async () => {
		const file = makeFile('empty.bin', '')
		let createdSize = -1
		mockRequest(async (path, init) => {
			const method = init?.method ?? 'GET'
			if (path === '/api/chat/files' && method === 'POST') {
				const body = JSON.parse(String(init?.body)) as { size: number }
				createdSize = body.size
				return uploadingStatus({
					id: ID,
					name: 'empty.bin',
					size: 0,
					chunks: 0,
					receivedChunks: [],
				})
			}
			if (path.endsWith('/complete')) {
				return completeMeta(ID)
			}
			throw new Error(`unexpected ${method} ${path}`)
		})

		uploadChatFile(file)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)

		expect(createdSize).toBe(0)
		expect(putUploadBlobMock).not.toHaveBeenCalled()
		expect(sendChatFileMock).toHaveBeenCalledWith(ID)
	})

	it('再次选择同一文件也会重新哈希并 POST，秒传由服务端判定', async () => {
		const storage = installStorage()
		const file = makeFile('again.bin', '0123456789ab')
		const ids = [READY_ID, NEW_ID]
		mockRequest(
			defaultRequestHandler({
				'POST /api/chat/files': () => {
					const id = ids.shift() ?? READY_ID
					return uploadingStatus({
						id,
						name: file.name,
						state: 'ready',
						receivedChunks: [0, 1, 2],
					})
				},
			}),
		)

		uploadChatFile(file)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)
		uploadChatFile(file)
		await waitFor(() => hashFileMock.mock.calls.length === 2)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)

		expect(hashFileMock).toHaveBeenCalledTimes(2)
		expect(
			requestMock.mock.calls.filter(
				([, init]) =>
					(init as RequestInit | undefined)?.method === 'POST' &&
					(init as RequestInit | undefined)?.body
						?.toString()
						.includes('"hash"'),
			),
		).toHaveLength(2)
		expect(putUploadBlobMock).not.toHaveBeenCalled()
		expect(sendChatFileMock.mock.calls).toEqual([[READY_ID], [NEW_ID]])
		expect(storage.size).toBe(0)
	})

	it('清理旧版本的 chat:upload localStorage 记录', async () => {
		const storage = installStorage({
			'chat:upload:old.bin\n5\n1': '{"uploadId":"old","hash":"old"}',
			'chat:other': 'keep',
		})
		const file = makeFile('legacy.bin', '0123456789ab')

		uploadChatFile(file)
		expect(storage.has('chat:upload:old.bin\n5\n1')).toBe(false)
		expect(storage.get('chat:other')).toBe('keep')
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)
		expect(hashFileMock).toHaveBeenCalledTimes(1)
	})

	it('上传中的历史会话通过 Create 的 receivedChunks 恢复，不使用本地索引', async () => {
		const storage = installStorage({
			'chat:upload:a.bin\n12\n17000000000':
				'{"uploadId":"stale","hash":"stale"}',
		})
		const file = makeFile()
		mockRequest(
			defaultRequestHandler({
				'POST /api/chat/files': () =>
					uploadingStatus({ receivedChunks: [0, 2] }),
			}),
		)
		const putIndexes: number[] = []
		mockPut((path) => {
			putIndexes.push(chunkIndex(path))
		})

		uploadChatFile(file)
		await waitFor(() => useChatFileStore.getState().uploads.length === 0)

		expect(hashFileMock).toHaveBeenCalledTimes(1)
		expect(putIndexes).toEqual([1])
		expect(storage.size).toBe(0)
		expect(sendChatFileMock).toHaveBeenCalledWith(ID)
	})
})
