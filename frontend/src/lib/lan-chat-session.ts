import {
	createLanChat,
	getOrCreateClientID,
	type LanChatError,
	type LanChatHandle,
	type LanChatMember,
	type LanChatMessage,
	type LanChatState,
} from './lan-chat'

const NAME_KEY = 'lan-chat:name'
const DEFAULT_NAME_PREFIX = '设备-'

export type LanChatSnapshot = {
	state: LanChatState
	error?: LanChatError
	members: LanChatMember[]
	notice?: string
}

export type LanChatListener = (
	snapshot: LanChatSnapshot,
	message?: LanChatMessage,
) => void

let handle: LanChatHandle | null = null
let snapshot: LanChatSnapshot = { state: 'closed', members: [] }
const listeners = new Set<LanChatListener>()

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
		console.warn('lan-chat: 无法读写昵称，使用临时昵称', error)
		return fallback
	}
}

function publish(
	next: Partial<LanChatSnapshot>,
	message?: LanChatMessage,
): void {
	snapshot = { ...snapshot, ...next }
	for (const listener of listeners) {
		listener(snapshot, message)
	}
}

// subscribeLanChat 立即回调一次当前快照，之后每次状态或成员变化再回调。
export function subscribeLanChat(listener: LanChatListener): () => void {
	listeners.add(listener)
	listener(snapshot)
	return () => {
		listeners.delete(listener)
	}
}

export function getLanChatSnapshot(): LanChatSnapshot {
	return snapshot
}

export function sendLanChatMessage(text: string): boolean {
	return handle?.send(text) ?? false
}

// startLanChat 由应用入口调用一次；重复调用是空操作。
export function startLanChat(): void {
	if (handle) {
		return
	}

	handle = createLanChat({
		name: getOrCreateName(),
		onMessage: (message) => publish({}, message),
		onMembers: (members, notice) => publish({ members, notice }),
		onState: (state, error) => publish({ state, error }),
	})
}

export function stopLanChat(): void {
	handle?.close()
	handle = null
	publish({ state: 'closed' })
}
