import {
	type ChatFile,
	type ChatHandle,
	type ChatMessage,
	createChat,
	getOrCreateClientID,
} from './chat'
import { applyChatSnapshot } from './chat-store'

const NAME_KEY = 'chat:name'
const DEFAULT_NAME_PREFIX = '设备-'

const messageListeners = new Set<(message: ChatMessage) => void>()

let handle: ChatHandle | null = null

// 消息不存内存，只转发给当前订阅者；连接状态和成员表进 store。
export function subscribeChatMessages(
	listener: (message: ChatMessage) => void,
): () => void {
	messageListeners.add(listener)
	return () => {
		messageListeners.delete(listener)
	}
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

export function sendChatMessage(text: string): boolean {
	return handle?.send(text) ?? false
}

export function sendChatFile(file: ChatFile): boolean {
	return handle?.sendFile(file) ?? false
}

// startChat 由应用入口调用一次；重复调用是空操作。
export function startChat(): void {
	if (handle) {
		return
	}

	handle = createChat({
		name: getOrCreateName(),
		onMessage: (message) => {
			for (const listener of messageListeners) {
				listener(message)
			}
		},
		onMembers: (members, notice) => applyChatSnapshot({ members, notice }),
		onState: (state, error) => applyChatSnapshot({ state, error }),
	})
}

// restartChat 给面板的「重新连接」用：断掉当前连接再按同一身份重连。
export function restartChat(): void {
	handle?.close()
	handle = null
	applyChatSnapshot({ state: 'connecting', error: undefined })
	startChat()
}

export function stopChat(): void {
	handle?.close()
	handle = null
	applyChatSnapshot({ state: 'closed' })
}
