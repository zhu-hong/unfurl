import { create } from 'zustand'
import type { ChatError, ChatMember, ChatMessage, ChatState } from './chat'
import { appendCapped, CHAT_ENTRY_LIMIT } from './chat-buffer'

export type ChatNotice = {
	id: string
	kind: 'notice'
	text: string
}

// 消息和系统提示共用一条时间线，保证加入/离开行出现在真实顺序里。
export type ChatEntry = ChatMessage | ChatNotice

export type ChatSnapshot = {
	state: ChatState
	error?: ChatError
	members: ChatMember[]
}

const initialSnapshot: ChatSnapshot = {
	state: 'closed',
	members: [],
}

let noticeSeq = 0

function nextNoticeID(): string {
	noticeSeq += 1
	return `notice-${Date.now()}-${noticeSeq}`
}

type ChatStore = ChatSnapshot & {
	// 消息和系统提示只留在本次运行的内存里，不落盘。
	entries: ChatEntry[]
	apply: (patch: Partial<ChatSnapshot>) => void
	appendMessage: (message: ChatMessage) => void
	appendNotice: (text: string) => void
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
	appendNotice: (text) =>
		set((state) => ({
			entries: appendCapped(
				state.entries,
				{ id: nextNoticeID(), kind: 'notice', text },
				CHAT_ENTRY_LIMIT,
			),
		})),
}))

export function applyChatSnapshot(patch: Partial<ChatSnapshot>): void {
	useChatStore.getState().apply(patch)
}

// appendChatMessage 由会话层在收到帧时调用，和页面是否挂载无关。
export function appendChatMessage(message: ChatMessage): void {
	useChatStore.getState().appendMessage(message)
}

// appendChatNotice 把 members 帧里的加入/离开提示写进同一条时间线。
export function appendChatNotice(text: string): void {
	useChatStore.getState().appendNotice(text)
}
