import { create } from 'zustand'
import type { ChatError, ChatMember, ChatMessage, ChatState } from './chat'
import { appendCapped, CHAT_ENTRY_LIMIT } from './chat-buffer'

export type ChatSnapshot = {
	state: ChatState
	error?: ChatError
	members: ChatMember[]
}

const initialSnapshot: ChatSnapshot = {
	state: 'closed',
	members: [],
}

type ChatStore = ChatSnapshot & {
	// 消息只留在本次运行的内存里，不落盘。
	entries: ChatMessage[]
	apply: (patch: Partial<ChatSnapshot>) => void
	appendMessage: (message: ChatMessage) => void
}

// 连接状态和最近消息放 store：右下角状态点和聊天页读同一份，切页不丢。
export const useChatStore = create<ChatStore>((set) => ({
	...initialSnapshot,
	entries: [],
	apply: (patch) => set(patch),
	appendMessage: (message) =>
		set((state) => ({
			entries: appendCapped(state.entries, message, CHAT_ENTRY_LIMIT),
		})),
}))

export function applyChatSnapshot(patch: Partial<ChatSnapshot>): void {
	useChatStore.getState().apply(patch)
}

// appendChatMessage 由会话层在收到帧时调用，和页面是否挂载无关。
export function appendChatMessage(message: ChatMessage): void {
	useChatStore.getState().appendMessage(message)
}
