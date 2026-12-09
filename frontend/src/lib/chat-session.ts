import {
	type ChatError,
	type ChatHandle,
	type ChatMember,
	type ChatMessage,
	type ChatState,
	createChat,
	getOrCreateClientID,
} from './chat'

const NAME_KEY = 'chat:name'
const DEFAULT_NAME_PREFIX = '设备-'

export type ChatSnapshot = {
	state: ChatState
	error?: ChatError
	members: ChatMember[]
	notice?: string
}

export type ChatListener = (
	snapshot: ChatSnapshot,
	message?: ChatMessage,
) => void

let handle: ChatHandle | null = null
let snapshot: ChatSnapshot = { state: 'closed', members: [] }
const listeners = new Set<ChatListener>()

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

function publish(next: Partial<ChatSnapshot>, message?: ChatMessage): void {
	snapshot = { ...snapshot, ...next }
	for (const listener of listeners) {
		listener(snapshot, message)
	}
}

// subscribeChat 立即回调一次当前快照，之后每次状态或成员变化再回调。
export function subscribeChat(listener: ChatListener): () => void {
	listeners.add(listener)
	listener(snapshot)
	return () => {
		listeners.delete(listener)
	}
}

export function getChatSnapshot(): ChatSnapshot {
	return snapshot
}

export function sendChatMessage(text: string): boolean {
	return handle?.send(text) ?? false
}

// startChat 由应用入口调用一次；重复调用是空操作。
export function startChat(): void {
	if (handle) {
		return
	}

	handle = createChat({
		name: getOrCreateName(),
		onMessage: (message) => publish({}, message),
		onMembers: (members, notice) => publish({ members, notice }),
		onState: (state, error) => publish({ state, error }),
	})
}

export function stopChat(): void {
	handle?.close()
	handle = null
	publish({ state: 'closed' })
}
