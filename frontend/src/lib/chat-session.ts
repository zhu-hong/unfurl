import { type ChatHandle, createChat } from './chat'
import {
	appendChatMessage,
	appendChatNotice,
	applyChatSnapshot,
} from './chat-store'
import { getUser, useUserStore } from './user'

let handle: ChatHandle | null = null

// 消息和系统提示写进 store，本次运行保留最近 200 条，不落盘。
export function sendChatMessage(text: string): boolean {
	return handle?.send(text) ?? false
}

// 文件消息在文件 ready 之后发送，只带 fileId。
export function sendChatFile(fileId: string): boolean {
	return handle?.sendFile(fileId) ?? false
}

// startChat 由应用入口调用一次；重复调用是空操作。
export function startChat(): void {
	if (handle) {
		return
	}

	handle = createChat({
		name: getUser().name,
		onMessage: appendChatMessage,
		onMembers: (members, notice) => {
			applyChatSnapshot({ members })
			// 自己的上线不播报：打开应用时保留空态，别人的加入/离开照常。
			const selfJoin = `${getUser().name} 加入了聊天`
			if (notice && notice !== selfJoin) {
				appendChatNotice(notice)
			}
		},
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

// 昵称改了就在现有连接上发重命名帧；没连上时只改本地，下次建连会用新名字。
useUserStore.subscribe((state, previous) => {
	if (state.name !== previous.name) {
		handle?.rename(state.name)
	}
})
