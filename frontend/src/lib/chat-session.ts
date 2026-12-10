import { type ChatHandle, type ChatMessage, createChat } from './chat'
import { applyChatSnapshot } from './chat-store'
import { getUser, useUserStore } from './user'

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

export function sendChatMessage(text: string): boolean {
	return handle?.send(text) ?? false
}

// startChat 由应用入口调用一次；重复调用是空操作。
export function startChat(): void {
	if (handle) {
		return
	}

	handle = createChat({
		name: getUser().name,
		onMessage: (message) => {
			for (const listener of messageListeners) {
				listener(message)
			}
		},
		onMembers: (members, notice) => applyChatSnapshot({ members, notice }),
		onState: (state, error) => applyChatSnapshot({ state, error }),
	})
}

// restartChat 给面板的「重新连接」和改昵称用：断掉当前连接再按同一身份重连。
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

// 昵称改了要带新昵称重连：服务端按 id 顶替旧连接，并向其他成员广播新成员表。
useUserStore.subscribe((state, previous) => {
	if (state.name !== previous.name && handle) {
		restartChat()
	}
})
