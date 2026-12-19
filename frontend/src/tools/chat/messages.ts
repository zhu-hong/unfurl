import type { ChatMember, ChatMessage } from '@/lib/chat'

// 相邻消息的合组窗口。超过这个间隔就断开分组，并在组前补一条时间分隔。
export const GROUP_GAP_MS = 5 * 60 * 1000

export type MessageGroupItem = {
	key: string
	from: ChatMember
	messages: ChatMessage[]
}

// buildTimeline 把消息按到达顺序铺成一条时间线，文本和文件消息按同一规则合组。
export function buildTimeline(entries: ChatMessage[]): MessageGroupItem[] {
	const items: MessageGroupItem[] = []
	let group: MessageGroupItem | null = null
	let lastTs: number | null = null

	for (const entry of entries) {
		const gap = lastTs === null ? Number.POSITIVE_INFINITY : entry.ts - lastTs
		lastTs = entry.ts

		if (group && group.from.id === entry.from.id && gap < GROUP_GAP_MS) {
			group.messages.push(entry)
			continue
		}

		group = {
			key: entry.id,
			from: entry.from,
			messages: [entry],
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

export const FOLD_TEXT_CHARS = 72

export function shouldFoldText(text: string): boolean {
	return countChars(text) > FOLD_TEXT_CHARS
}

// countAfterEntry 数 anchor 之后新增的条目；anchor 被容量截掉时按当前全部算。
export function countAfterEntry(
	entries: readonly ChatMessage[],
	anchorId: string | null,
): number {
	if (anchorId === null) {
		return 0
	}
	const index = entries.findIndex((entry) => entry.id === anchorId)
	if (index === -1) {
		return entries.length
	}
	return entries.length - index - 1
}

export type StableGroupKeys = {
	keys: string[]
	lookup: Map<string, string>
}

// 缓冲截断会换掉组首消息；把上一轮的组 key 按消息 id 续到现有组上，
// 避免 MessageGroup 的 key 变化把整组旧气泡重挂载。
export function stableGroupKeys(
	items: readonly MessageGroupItem[],
	previous: ReadonlyMap<string, string>,
): StableGroupKeys {
	const keys: string[] = []
	const lookup = new Map<string, string>()

	for (const item of items) {
		let key = item.key
		for (const message of item.messages) {
			const previousKey = previous.get(message.id)
			if (previousKey !== undefined) {
				key = previousKey
				break
			}
		}
		keys.push(key)
		for (const message of item.messages) {
			lookup.set(message.id, key)
		}
	}

	return { keys, lookup }
}
