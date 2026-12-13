import type { ChatMember, ChatMessage } from '@/lib/chat'

// 相邻消息的合组窗口。超过这个间隔就断开分组，并在组前补一条时间分隔。
export const GROUP_GAP_MS = 5 * 60 * 1000

export type TextMessage = Extract<ChatMessage, { kind: 'text' }>

export type MessageGroup = {
	key: string
	from: ChatMember
	messages: TextMessage[]
	startedAt: number
	showTime: boolean
}

// groupMessages 只看文本帧；文件帧等上传协议落地后再接。
export function groupMessages(messages: ChatMessage[]): MessageGroup[] {
	const groups: MessageGroup[] = []
	let lastTs: number | null = null

	for (const message of messages) {
		if (message.kind !== 'text') {
			continue
		}

		const gap = lastTs === null ? Number.POSITIVE_INFINITY : message.ts - lastTs
		lastTs = message.ts

		const previous = groups.at(-1)
		if (
			previous &&
			previous.from.id === message.from.id &&
			gap < GROUP_GAP_MS
		) {
			previous.messages.push(message)
			continue
		}

		groups.push({
			key: message.id,
			from: message.from,
			messages: [message],
			startedAt: message.ts,
			// 首组一定带时间；同一个人聊着聊着跨过窗口，也补一条。
			showTime: groups.length === 0 || gap >= GROUP_GAP_MS,
		})
	}

	return groups
}

function pad(value: number): string {
	return String(value).padStart(2, '0')
}

// formatDivider 用本地时间：当天只给时分，跨天补日期。
export function formatDivider(ts: number, now: number = Date.now()): string {
	const date = new Date(ts)
	const current = new Date(now)
	const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`

	if (
		date.getFullYear() === current.getFullYear() &&
		date.getMonth() === current.getMonth() &&
		date.getDate() === current.getDate()
	) {
		return clock
	}

	return `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`
}

// countChars 按 code point 数，和服务端 utf8.RuneCountInString 对齐。
export function countChars(text: string): number {
	return Array.from(text).length
}
