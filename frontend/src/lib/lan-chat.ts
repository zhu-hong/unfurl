import { API_BASE } from '@/config/app'

const ID_KEY = 'lan-chat:id'
const TEXT_LIMIT = 2000
const RECONNECT_MIN_MS = 1000
const RECONNECT_MAX_MS = 10000

export type LanChatState = 'connecting' | 'open' | 'reconnecting' | 'closed'

export type LanChatMember = {
	id: string
	name: string
}

export type LanChatMessage = {
	id: string
	from: LanChatMember
	text: string
	ts: number
}

export type LanChatError = {
	code: string
	message: string
}

export type LanChatOptions = {
	name: string
	onMessage: (message: LanChatMessage) => void
	onMembers: (members: LanChatMember[], notice?: string) => void
	onState: (state: LanChatState, error?: LanChatError) => void
}

export type LanChatHandle = {
	send: (text: string) => boolean
	close: () => void
}

// 服务端下发的帧。error 只出现在连接内的协议错误，握手失败仍是 HTTP 信封。
type ServerFrame =
	| { type: 'welcome'; self: LanChatMember; members: LanChatMember[] }
	| { type: 'members'; members: LanChatMember[]; notice?: string }
	| {
			type: 'message'
			id: string
			from: LanChatMember
			text: string
			ts: number
	  }
	| { type: 'error'; code: string; message: string }

// readClientID 取本机持久身份；存不进去也继续用临时值，别让隐私模式卡死连接。
function readClientID(): string {
	try {
		const stored = localStorage.getItem(ID_KEY)
		if (stored) {
			return stored
		}
		const id = crypto.randomUUID()
		localStorage.setItem(ID_KEY, id)
		return id
	} catch (error) {
		console.warn('lan-chat: 无法读写 localStorage，本次会话使用临时 ID', error)
		return crypto.randomUUID()
	}
}

function parseFrame(raw: string): ServerFrame | null {
	try {
		return JSON.parse(raw) as ServerFrame
	} catch (error) {
		console.warn('lan-chat: 无法解析服务端帧', error, raw)
		return null
	}
}

// createLanChat 维护一条到 /api/ws 的连接：建连、退避重连、收发回调。
// 它不渲染任何东西，也不弹提示，所有结果都通过回调交给调用方。
export function createLanChat(options: LanChatOptions): LanChatHandle {
	const clientId = readClientID()

	let socket: WebSocket | null = null
	let closed = false
	let stoppedByServer = false
	let retryDelay = RECONNECT_MIN_MS
	let retryTimer: ReturnType<typeof setTimeout> | null = null

	const connect = () => {
		if (closed) {
			return
		}

		options.onState('connecting')

		const base = API_BASE.replace(/^http/, 'ws')
		const url = `${base}/api/ws?id=${encodeURIComponent(clientId)}&name=${encodeURIComponent(options.name)}`
		const current = new WebSocket(url)
		socket = current

		current.onmessage = (event) => {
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
					options.onState('open')
					options.onMembers(frame.members)
					break
				case 'members':
					options.onMembers(frame.members, frame.notice)
					break
				case 'message':
					options.onMessage({
						id: frame.id,
						from: frame.from,
						text: frame.text,
						ts: frame.ts,
					})
					break
				case 'error':
					if (frame.code === 'chat_full') {
						stoppedByServer = true
					}
					options.onState('closed', {
						code: frame.code,
						message: frame.message,
					})
					break
			}
		}

		current.onclose = () => {
			if (socket === current) {
				socket = null
			}
			if (closed || stoppedByServer) {
				return
			}

			options.onState('reconnecting')
			retryTimer = setTimeout(() => {
				retryTimer = null
				connect()
			}, retryDelay)
			retryDelay = Math.min(retryDelay * 2, RECONNECT_MAX_MS)
		}

		// 浏览器不暴露握手状态和原因，细节只能等 onclose；这里只留下原始事件。
		current.onerror = (event) => {
			console.warn('lan-chat: 连接出错', event)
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
		socket.send(JSON.stringify({ type: 'message', text: trimmed }))
		return true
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
		socket?.close()
		socket = null

		options.onState('closed')
	}

	connect()

	return { send, close }
}
