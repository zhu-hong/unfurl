import { create } from 'zustand'
import type { ChatError, ChatMember, ChatState } from './chat'

export type ChatSnapshot = {
	state: ChatState
	error?: ChatError
	members: ChatMember[]
	notice?: string
}

const initialSnapshot: ChatSnapshot = {
	state: 'closed',
	members: [],
}

type ChatStore = ChatSnapshot & {
	apply: (patch: Partial<ChatSnapshot>) => void
}

// 连接状态放 store：右下角的状态点和以后聊天页订阅同一份数据。
export const useChatStore = create<ChatStore>((set) => ({
	...initialSnapshot,
	apply: (patch) => set(patch),
}))

export function applyChatSnapshot(patch: Partial<ChatSnapshot>): void {
	useChatStore.getState().apply(patch)
}
