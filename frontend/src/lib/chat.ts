import { customAlphabet } from 'nanoid'
import { API_BASE } from '@/config/app'

const ID_KEY = 'chat:id'
const NAME_KEY = 'chat:name'
const DEFAULT_NAME_PREFIX = '设备-'
const TEXT_LIMIT = 2000
const RECONNECT_MIN_MS = 1000
const RECONNECT_MAX_MS = 10000
const HEARTBEAT_INTERVAL_MS = 15000
const HEARTBEAT_TIMEOUT_MS = 30000
// 服务端顶替旧连接时用的关闭码，见 usecase/chat 的 CloseReplaced。
const REPLACED_CLOSE_CODE = 4002

export type ChatState = 'connecting' | 'open' | 'reconnecting' | 'closed'

export type ChatMember = {
	id: string
	name: string
}

export type ChatFile = {
	name: string
	size: number
	mime: string
	url: string
}

// 消息按 kind 分两种；渲染方按 kind 分支，不猜字段。
export type ChatMessage =
	| { id: string; from: ChatMember; ts: number; kind: 'text'; text: string }
	| { id: string; from: ChatMember; ts: number; kind: 'file'; file: ChatFile }

export type ChatError = {
	code: string
	message: string
}

export type ChatOptions = {
	name: string
	onMessage: (message: ChatMessage) => void
	onMembers: (members: ChatMember[], notice?: string) => void
	onState: (state: ChatState, error?: ChatError) => void
}

export type ChatHandle = {
	send: (text: string) => boolean
	close: () => void
}

// 服务端下发的帧。error 只出现在连接内的协议错误，握手失败仍是 HTTP 信封。
type ServerFrame =
	| { type: 'welcome'; self: ChatMember; members: ChatMember[] }
	| { type: 'members'; members: ChatMember[]; notice?: string }
	| {
			type: 'message'
			kind: 'text'
			id: string
			from: ChatMember
			text: string
			ts: number
	  }
	| {
			type: 'message'
			kind: 'file'
			id: string
			from: ChatMember
			file: ChatFile
			ts: number
	  }
	| { type: 'pong' }
	| { type: 'error'; code: string; message: string }

// 12 位小写字母数字，对上服务端 [A-Za-z0-9-]、8..64 位的规则。
// 不用 crypto.randomUUID：局域网用 http 打开时不是安全上下文，那个 API 不存在。
const newClientID = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 12)

// getOrCreateClientID 取本机持久身份；存不进去也继续用临时值，别让隐私模式卡死连接。
export function getOrCreateClientID(): string {
	try {
		const stored = localStorage.getItem(ID_KEY)
		if (stored) {
			return stored
		}
		const id = newClientID()
		localStorage.setItem(ID_KEY, id)
		return id
	} catch (error) {
		console.warn('chat: 无法读写 localStorage，本次会话使用临时 ID', error)
		return newClientID()
	}
}

// uploadChatFile 把文件交给服务端，服务端存好后再广播一条文件消息；
// 客户端自己不发文件消息。失败时抛错，由调用方决定怎么提示。
export async function uploadChatFile(file: File): Promise<ChatFile> {
	const id = getOrCreateClientID()
	const name = getOrCreateName()
	const endpoint = `${API_BASE}/api/files?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}&filename=${encodeURIComponent(file.name)}`

	const response = await fetch(endpoint, {
		method: 'POST',
		headers: { 'Content-Type': file.type || 'application/octet-stream' },
		body: file,
	})
	if (!response.ok) {
		console.warn('chat: 文件上传失败', response.status)
		throw new Error(`上传失败（HTTP ${response.status}）`)
	}
	return (await response.json()) as ChatFile
}

// getOrCreateName 给启动即连一个可读的默认昵称；以后 UI 改昵称时覆盖同一个 key。
export function getOrCreateName(): string {
	const fallback = DEFAULT_NAME_PREFIX + getOrCreateClientID().slice(0, 4)
	try {
		const stored = localStorage.getItem(NAME_KEY)
		if (stored) {
			return stored
		}
		localStorage.setItem(NAME_KEY, fallback)
		return fallback
	} catch (error) {
		console.warn('chat: 无法读写昵称，使用临时昵称', error)
		return fallback
	}
}

function parseFrame(raw: string): ServerFrame | null {
	try {
		return JSON.parse(raw) as ServerFrame
	} catch (error) {
		console.warn('chat: 无法解析服务端帧', error, raw)
		return null
	}
}

// createChat 维护一条到 /api/ws 的连接：建连、心跳、退避重连、收发回调。
// 它不渲染任何东西，也不弹提示，所有结果都通过回调交给调用方。
export function createChat(options: ChatOptions): ChatHandle {
	const clientId = getOrCreateClientID()

	let socket: WebSocket | null = null
	let state: ChatState = 'closed'
	let closed = false
	let stoppedByServer = false
	let retryDelay = RECONNECT_MIN_MS
	let retryTimer: ReturnType<typeof setTimeout> | null = null
	let heartbeatTimer: ReturnType<typeof setInterval> | null = null

	const setState = (next: ChatState, error?: ChatError) => {
		state = next
		options.onState(next, error)
	}

	const stopHeartbeat = () => {
		if (heartbeatTimer !== null) {
			clearInterval(heartbeatTimer)
			heartbeatTimer = null
		}
	}

	// 服务端每 30s 发 WS ping，浏览器自动回 pong，JS 看不到；这里用应用层
	// ping/pong 让前端也能发现服务端或链路已经死了。
	const startHeartbeat = (ws: WebSocket) => {
		stopHeartbeat()
		let lastFrameAt = Date.now()

		heartbeatTimer = setInterval(() => {
			if (socket !== ws || ws.readyState !== WebSocket.OPEN) {
				return
			}
			if (Date.now() - lastFrameAt > HEARTBEAT_TIMEOUT_MS) {
				// 关闭会走 onclose，由它按退避重连。
				ws.close()
				return
			}
			try {
				ws.send(JSON.stringify({ type: 'ping' }))
			} catch (error) {
				console.warn('chat: 心跳发送失败', error)
				ws.close()
			}
		}, HEARTBEAT_INTERVAL_MS)

		return () => {
			lastFrameAt = Date.now()
		}
	}

	const connect = (retry = false) => {
		if (closed) {
			return
		}

		// 重试时保持「重连中」，否则状态会在连接中/重连中之间来回闪。
		if (!retry) {
			setState('connecting')
		}

		const base = API_BASE.replace(/^http/, 'ws')
		const url = `${base}/api/ws?id=${encodeURIComponent(clientId)}&name=${encodeURIComponent(options.name)}`
		const current = new WebSocket(url)
		socket = current

		const markAlive = startHeartbeat(current)

		current.onopen = () => {
			markAlive()
		}

		current.onmessage = (event) => {
			markAlive()
			if (typeof event.data !== 'string') {
				return
			}
			const frame = parseFrame(event.data)
			if (!frame) {
				return
			}

			switch (frame.type) {
				case 'welcome':
					retryDelay = RECONNECT_MIN_MS
					setState('open')
					options.onMembers(frame.members)
					break
				case 'members':
					options.onMembers(frame.members, frame.notice)
					break
				case 'message':
					options.onMessage(
						frame.kind === 'file'
							? {
									id: frame.id,
									from: frame.from,
									ts: frame.ts,
									kind: 'file',
									file: frame.file,
								}
							: {
									id: frame.id,
									from: frame.from,
									ts: frame.ts,
									kind: 'text',
									text: frame.text,
								},
					)
					break
				case 'pong':
					break
				case 'error':
					if (frame.code === 'chat_full') {
						stoppedByServer = true
						setState('closed', { code: frame.code, message: frame.message })
					} else {
						// 服务端回完错误帧还会继续读，连接没断，别把它报成已关闭。
						setState(state, { code: frame.code, message: frame.message })
					}
					break
			}
		}

		current.onclose = (event) => {
			stopHeartbeat()
			if (socket === current) {
				socket = null
			}
			if (closed || stoppedByServer) {
				return
			}

			// 同一身份在另一个窗口连上会把这条顶掉；再重连只会互相踢，停下来。
			if (event.code === REPLACED_CLOSE_CODE) {
				stoppedByServer = true
				setState('closed', {
					code: 'chat_replaced',
					message: '同一身份已在另一个窗口连接',
				})
				return
			}

			setState('reconnecting')
			retryTimer = setTimeout(() => {
				retryTimer = null
				connect(true)
			}, retryDelay)
			retryDelay = Math.min(retryDelay * 2, RECONNECT_MAX_MS)
		}

		// 浏览器不暴露握手状态和原因，细节只能等 onclose；这里只留下原始事件。
		current.onerror = (event) => {
			console.warn('chat: 连接出错', event)
		}
	}

	const send = (text: string): boolean => {
		const trimmed = text.trim()
		if (trimmed === '' || [...trimmed].length > TEXT_LIMIT) {
			return false
		}
		if (!socket || socket.readyState !== WebSocket.OPEN) {
			return false
		}
		try {
			socket.send(
				JSON.stringify({ type: 'message', kind: 'text', text: trimmed }),
			)
			return true
		} catch (error) {
			console.warn('chat: 发送失败', error)
			return false
		}
	}

	const close = () => {
		if (closed) {
			return
		}
		closed = true

		if (retryTimer !== null) {
			clearTimeout(retryTimer)
			retryTimer = null
		}
		stopHeartbeat()
		socket?.close()
		socket = null

		setState('closed')
	}

	connect()

	return { send, close }
}
