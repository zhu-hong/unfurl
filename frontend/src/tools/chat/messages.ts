import type { ChatMember, ChatMessage } from '@/lib/chat'
import type { ChatEntry } from '@/lib/chat-store'

// 相邻消息的合组窗口。超过这个间隔就断开分组，并在组前补一条时间分隔。
export const GROUP_GAP_MS = 5 * 60 * 1000

export type TextMessage = Extract<ChatMessage, { kind: 'text' }>

export type MessageGroupItem = {
	kind: 'group'
	key: string
	from: ChatMember
	messages: TextMessage[]
	startedAt: number
	showTime: boolean
}

export type ChatNoticeItem = {
	kind: 'notice'
	key: string
	text: string
}

export type ChatTimelineItem = MessageGroupItem | ChatNoticeItem

// buildTimeline 把消息和加入/离开提示按到达顺序铺成一条时间线。
// 提示会打断同一发送者的分组；文件帧暂不渲染。
export function buildTimeline(entries: ChatEntry[]): ChatTimelineItem[] {
	const items: ChatTimelineItem[] = []
	let group: MessageGroupItem | null = null
	let lastTextTs: number | null = null

	for (const entry of entries) {
		if (entry.kind === 'notice') {
			group = null
			items.push({ kind: 'notice', key: entry.id, text: entry.text })
			continue
		}
		if (entry.kind !== 'text') {
			continue
		}

		const gap =
			lastTextTs === null ? Number.POSITIVE_INFINITY : entry.ts - lastTextTs
		const showTime = lastTextTs === null || gap >= GROUP_GAP_MS
		lastTextTs = entry.ts

		if (group && group.from.id === entry.from.id && gap < GROUP_GAP_MS) {
			group.messages.push(entry)
			continue
		}

		group = {
			kind: 'group',
			key: entry.id,
			from: entry.from,
			messages: [entry],
			startedAt: entry.ts,
			showTime,
		}
		items.push(group)
	}

	return items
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
