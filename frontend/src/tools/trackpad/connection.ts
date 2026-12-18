import { parseTrackpadFrame } from './frames'

export type TrackpadMouseButton = 'left' | 'right'
export type TrackpadKey = 'enter' | 'backspace'
export const TRACKPAD_BAD_MESSAGE = 'trackpad_bad_message'
export const TRACKPAD_AWAKE = 'trackpad_awake'

export type TrackpadCommand =
	| { type: 'move'; dx: number; dy: number }
	| { type: 'scroll'; dx: number; dy: number }
	| { type: 'zoom'; dy: number }
	| { type: 'click'; button: TrackpadMouseButton }
	| { type: 'down'; button: TrackpadMouseButton }
	| { type: 'up'; button: TrackpadMouseButton }
	| { type: 'text'; text: string }
	| { type: 'key'; key: TrackpadKey }
	| { type: 'ping' }

export type TrackpadConnectionState =
	| 'connecting'
	| 'open'
	| 'reconnecting'
	| 'controlled'
	| 'closed'

export type TrackpadConnectionError = {
	code: string
	message: string
}

export class TrackpadRequestError extends Error {
	readonly code: string

	constructor(code: string, message: string) {
		super(message)
		this.name = 'TrackpadRequestError'
		this.code = code
	}
}

export type TrackpadConnectionSnapshot = {
	state: TrackpadConnectionState
	error?: TrackpadConnectionError
}

export type TrackpadSocket = {
	readyState: number
	onopen: (() => void) | null
	onmessage: ((event: { data: unknown }) => void) | null
	onclose: ((event: { code: number; reason: string }) => void) | null
	onerror: ((event: unknown) => void) | null
	send(data: string): void
	close(code?: number, reason?: string): void
}

export type TrackpadSocketOptions = {
	createSocket?: (url: string) => TrackpadSocket
	onMessageRejected?: (error: TrackpadConnectionError) => void
}

export type TrackpadConnection = {
	send(command: TrackpadCommand): boolean
	sendText(text: string): Promise<number>
	sendKey(key: TrackpadKey): Promise<void>
	reconnect(): void
	takeover(): void
	close(): void
	snapshot(): TrackpadConnectionSnapshot
	subscribeAwake(listener: () => void): () => void
	subscribe(
		listener: (snapshot: TrackpadConnectionSnapshot) => void,
	): () => void
}

const OPEN = 1
const RETRY_MIN_MS = 1000
const RETRY_MAX_MS = 5000
const RETRY_FACTOR = 1.7
const HEARTBEAT_INTERVAL_MS = 15000
const HEARTBEAT_TIMEOUT_MS = 30000

const CLOSE_REPLACED = 4003
const CLOSE_PERMISSION = 4004
const CLOSE_CONTROLLED = 4005
const CLOSE_INPUT_FAILED = 1011
const CLOSE_POLICY = 1008

const PING_FRAME = JSON.stringify({ type: 'ping' })

type Pending<T> = {
	resolve: (value: T) => void
	reject: (reason: unknown) => void
}

type TrackpadSocketLike = TrackpadSocket

function defaultCreateSocket(url: string): TrackpadSocketLike {
	// 浏览器 WebSocket 的事件对象类型比这里宽，只用到 code/reason/data。
	return new WebSocket(url) as unknown as TrackpadSocketLike
}

function takeoverURL(url: string): string {
	const separator = url.includes('?') ? '&' : '?'
	return `${url}${separator}takeover=1`
}

function terminalError(code: number): TrackpadConnectionError | null {
	switch (code) {
		case CLOSE_REPLACED:
			return {
				code: 'trackpad_replaced',
				message: '触摸板已被其他设备接管',
			}
		case CLOSE_PERMISSION:
			return {
				code: 'trackpad_permission_required',
				message: '需要辅助功能权限',
			}
		case CLOSE_INPUT_FAILED:
			return {
				code: 'trackpad_input_failed',
				message: '输入注入失败，请检查辅助功能权限。',
			}
		case CLOSE_POLICY:
			return {
				code: 'trackpad_protocol_error',
				message: '连接被服务端关闭',
			}
		default:
			return null
	}
}

function detach(target: TrackpadSocket): void {
	target.onopen = null
	target.onmessage = null
	target.onclose = null
	target.onerror = null
}

export function createTrackpadConnection(
	url: string,
	options: TrackpadSocketOptions = {},
): TrackpadConnection {
	const createSocket = options.createSocket ?? defaultCreateSocket

	let current: TrackpadConnectionSnapshot = { state: 'connecting' }
	const listeners = new Set<(snapshot: TrackpadConnectionSnapshot) => void>()

	let socket: TrackpadSocket | null = null
	let retryDelay = RETRY_MIN_MS
	let retryTimer: ReturnType<typeof setTimeout> | null = null
	let heartbeatTimer: ReturnType<typeof setInterval> | null = null
	let lastFrameAt = 0
	let userClosed = false
	let blocked = false
	let lastError: TrackpadConnectionError | undefined
	let pendingText: Pending<number> | null = null
	let pendingKey: Pending<void> | null = null
	const awakeListeners = new Set<() => void>()

	const emit = (next: TrackpadConnectionSnapshot): void => {
		current = next
		for (const listener of [...listeners]) {
			listener(current)
		}
	}

	const isOpen = (): boolean =>
		current.state === 'open' && socket !== null && socket.readyState === OPEN

	const rejectPending = (
		message: string,
		code = 'trackpad_request_failed',
	): void => {
		const reason = new TrackpadRequestError(code, message)
		if (pendingText) {
			const pending = pendingText
			pendingText = null
			pending.reject(reason)
		}
		if (pendingKey) {
			const pending = pendingKey
			pendingKey = null
			pending.reject(reason)
		}
	}

	const clearRetry = (): void => {
		if (retryTimer !== null) {
			clearTimeout(retryTimer)
			retryTimer = null
		}
	}

	const stopHeartbeat = (): void => {
		if (heartbeatTimer !== null) {
			clearInterval(heartbeatTimer)
			heartbeatTimer = null
		}
	}

	const sendRaw = (payload: string): boolean => {
		const target = socket
		if (target === null || target.readyState !== OPEN) {
			return false
		}
		try {
			target.send(payload)
			return true
		} catch (cause) {
			console.warn('触摸板发送失败', cause)
			try {
				target.close()
			} catch (closeCause) {
				console.warn('触摸板关闭失败', closeCause)
			}
			return false
		}
	}

	const terminate = (error: TrackpadConnectionError): void => {
		blocked = true
		lastError = error
		stopHeartbeat()
		clearRetry()
		rejectPending(error.message, error.code)

		const previous = socket
		socket = null
		if (previous !== null) {
			detach(previous)
			try {
				previous.close(1000, 'client error')
			} catch (cause) {
				console.warn('触摸板关闭失败', cause)
			}
		}
		emit({ state: 'closed', error })
	}

	const scheduleReconnect = (): void => {
		const delay = retryDelay
		retryDelay = Math.min(RETRY_MAX_MS, Math.round(retryDelay * RETRY_FACTOR))
		emit({ state: 'reconnecting' })
		clearRetry()
		retryTimer = setTimeout(() => {
			retryTimer = null
			connect()
		}, delay)
	}

	const handleClose = (
		target: TrackpadSocket,
		code: number,
		_reason: string,
	): void => {
		if (target !== socket) {
			return
		}
		socket = null
		stopHeartbeat()
		rejectPending('连接已断开')

		if (userClosed) {
			emit({ state: 'closed' })
			return
		}
		if (blocked) {
			emit({ state: 'closed', error: lastError })
			return
		}

		if (code === CLOSE_CONTROLLED) {
			blocked = true
			lastError = undefined
			emit({ state: 'controlled' })
			return
		}

		const terminal = terminalError(code)
		if (terminal) {
			blocked = true
			lastError = terminal
			emit({ state: 'closed', error: terminal })
			return
		}
		scheduleReconnect()
	}

	const handleMessage = (target: TrackpadSocket, data: unknown): void => {
		if (target !== socket) {
			return
		}
		lastFrameAt = Date.now()
		if (typeof data !== 'string') {
			console.warn('触摸板收到非文本帧', data)
			return
		}
		const frame = parseTrackpadFrame(data)
		if (!frame) {
			console.warn('触摸板无法解析服务端帧', data)
			return
		}

		switch (frame.type) {
			case 'pong':
				break
			case 'typed':
				if (pendingText) {
					const pending = pendingText
					pendingText = null
					pending.resolve(frame.chars)
				} else {
					console.warn('触摸板收到意外 typed 帧', frame)
				}
				break
			case 'keyed':
				if (pendingKey) {
					const pending = pendingKey
					pendingKey = null
					pending.resolve()
				} else {
					console.warn('触摸板收到意外 keyed 帧', frame)
				}
				break
			case 'error':
				if (frame.code === TRACKPAD_BAD_MESSAGE) {
					rejectPending(frame.message, frame.code)
					options.onMessageRejected?.({
						code: frame.code,
						message: frame.message,
					})
					break
				}
				terminate({ code: frame.code, message: frame.message })
				break
			case 'awake':
				rejectPending('已唤醒屏幕，请再操作一次', TRACKPAD_AWAKE)
				for (const listener of [...awakeListeners]) {
					listener()
				}
				break
		}
	}

	const startHeartbeat = (): void => {
		stopHeartbeat()
		heartbeatTimer = setInterval(() => {
			const target = socket
			if (target === null || target.readyState !== OPEN) {
				return
			}
			if (Date.now() - lastFrameAt > HEARTBEAT_TIMEOUT_MS) {
				try {
					target.close()
				} catch (cause) {
					console.warn('触摸板心跳超时关闭失败', cause)
				}
				return
			}
			sendRaw(PING_FRAME)
		}, HEARTBEAT_INTERVAL_MS)
	}

	const connect = (takeover = false): void => {
		if (userClosed || socket !== null) {
			return
		}

		let target: TrackpadSocket
		try {
			target = createSocket(takeover ? takeoverURL(url) : url)
		} catch (cause) {
			console.error('触摸板连接创建失败', cause)
			blocked = true
			lastError = {
				code: 'trackpad_connect_failed',
				message: '无法连接触摸板',
			}
			emit({ state: 'closed', error: lastError })
			return
		}
		socket = target

		target.onopen = () => {
			if (target !== socket) {
				return
			}
			retryDelay = RETRY_MIN_MS
			lastError = undefined
			lastFrameAt = Date.now()
			emit({ state: 'open' })
			startHeartbeat()
		}
		target.onmessage = (event) => {
			handleMessage(target, event.data)
		}
		target.onclose = (event) => {
			handleClose(target, event.code, event.reason)
		}
		target.onerror = (event) => {
			if (target === socket) {
				console.warn('触摸板连接出错', event)
			}
		}
	}

	const restart = (takeover: boolean): void => {
		userClosed = false
		blocked = false
		lastError = undefined
		clearRetry()
		stopHeartbeat()
		rejectPending('连接已断开')

		const previous = socket
		socket = null
		if (previous !== null) {
			detach(previous)
			try {
				previous.close(1000, takeover ? 'client takeover' : 'client reconnect')
			} catch (cause) {
				console.warn('触摸板关闭失败', cause)
			}
		}
		retryDelay = RETRY_MIN_MS
		emit({ state: 'connecting' })
		connect(takeover)
	}

	const connection: TrackpadConnection = {
		send(command) {
			if (!isOpen()) {
				return false
			}
			return sendRaw(JSON.stringify(command))
		},

		sendText(text) {
			if (!isOpen()) {
				return Promise.reject(new Error('还未连接'))
			}
			if (pendingText !== null || pendingKey !== null) {
				return Promise.reject(new Error('上一条输入还没完成'))
			}
			return new Promise<number>((resolve, reject) => {
				pendingText = { resolve, reject }
				if (!sendRaw(JSON.stringify({ type: 'text', text }))) {
					pendingText = null
					reject(new Error('发送失败'))
				}
			})
		},

		sendKey(key) {
			if (!isOpen()) {
				return Promise.reject(new Error('还未连接'))
			}
			if (pendingText !== null || pendingKey !== null) {
				return Promise.reject(new Error('上一条输入还没完成'))
			}
			return new Promise<void>((resolve, reject) => {
				pendingKey = { resolve, reject }
				if (!sendRaw(JSON.stringify({ type: 'key', key }))) {
					pendingKey = null
					reject(new Error('发送失败'))
				}
			})
		},

		reconnect() {
			restart(false)
		},

		takeover() {
			restart(true)
		},

		close() {
			userClosed = true
			blocked = false
			clearRetry()
			stopHeartbeat()
			rejectPending('连接已断开')

			const previous = socket
			socket = null
			if (previous !== null) {
				detach(previous)
				try {
					previous.close(1000, 'client closed')
				} catch (cause) {
					console.warn('触摸板关闭失败', cause)
				}
			}
			emit({ state: 'closed' })
		},

		snapshot() {
			return current
		},

		subscribeAwake(listener) {
			awakeListeners.add(listener)
			return () => {
				awakeListeners.delete(listener)
			}
		},

		subscribe(listener) {
			listeners.add(listener)
			listener(current)
			return () => {
				listeners.delete(listener)
			}
		},
	}

	connect()
	return connection
}
