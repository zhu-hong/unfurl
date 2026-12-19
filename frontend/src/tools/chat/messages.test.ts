import { describe, expect, it } from 'vitest'
import type { ChatMember, ChatMessage } from '../../lib/chat'
import type { ChatEntry } from '../../lib/chat-store'
import {
	buildTimeline,
	countChars,
	formatDivider,
	GROUP_GAP_MS,
} from './messages'

const a: ChatMember = { id: 'a', name: '甲' }
const b: ChatMember = { id: 'b', name: '乙' }

function text(
	id: string,
	from: ChatMember,
	ts: number,
	value = 'x',
): ChatMessage {
	return { id, from, ts, kind: 'text', text: value }
}

function fileMessage(
	id: string,
	from: ChatMember,
	ts: number,
	name = 'a.png',
): ChatMessage {
	return {
		id,
		from,
		ts,
		kind: 'file',
		file: {
			name,
			size: 1,
			mime: 'image/png',
			url: 'https://example.com/a.png',
		},
	}
}

function notice(id: string, value: string): ChatEntry {
	return { id, kind: 'notice', text: value }
}

describe('buildTimeline', () => {
	it('同一发送者 5 分钟内合成一组', () => {
		const items = buildTimeline([text('1', a, 0), text('2', a, 60_000)])
		expect(items).toHaveLength(1)
		const [item] = items
		if (item.kind !== 'group') {
			throw new Error('expected a message group')
		}
		expect(item.showTime).toBe(true)
		expect(item.messages).toHaveLength(2)
	})

	it('换发送者开新组但不重复时间分隔', () => {
		const items = buildTimeline([text('1', a, 0), text('2', b, 60_000)])
		expect(
			items.map((item) => (item.kind === 'group' ? item.from.id : item.kind)),
		).toEqual(['a', 'b'])
		const [first, second] = items
		if (first.kind !== 'group' || second.kind !== 'group') {
			throw new Error('expected two message groups')
		}
		expect(first.showTime).toBe(true)
		expect(second.showTime).toBe(false)
	})

	it('间隔满 5 分钟开新组并显示时间', () => {
		const items = buildTimeline([text('1', a, 0), text('2', a, GROUP_GAP_MS)])
		expect(items).toHaveLength(2)
		const second = items[1]
		if (second.kind !== 'group') {
			throw new Error('expected a message group')
		}
		expect(second.showTime).toBe(true)
	})

	it('文件消息进入时间线，和同发送者的文本合组', () => {
		const file = fileMessage('f', a, 60_000)
		const items = buildTimeline([text('1', a, 0), file])
		expect(items).toHaveLength(1)
		const [item] = items
		if (item.kind !== 'group') {
			throw new Error('expected a message group')
		}
		expect(item.messages.map((message) => message.kind)).toEqual([
			'text',
			'file',
		])
		expect(item.showTime).toBe(true)
	})

	it('不同发送者的文件消息开新组但不重复时间分隔', () => {
		const items = buildTimeline([text('1', a, 0), fileMessage('f', b, 60_000)])
		expect(
			items.map((item) => (item.kind === 'group' ? item.from.id : item.kind)),
		).toEqual(['a', 'b'])
		const second = items[1]
		if (second.kind !== 'group') {
			throw new Error('expected a message group')
		}
		expect(second.showTime).toBe(false)
		expect(second.messages[0].kind).toBe('file')
	})

	it('文件消息间隔满 5 分钟开新组并显示时间', () => {
		const items = buildTimeline([
			fileMessage('f1', a, 0),
			fileMessage('f2', a, GROUP_GAP_MS),
		])
		expect(items).toHaveLength(2)
		const second = items[1]
		if (second.kind !== 'group') {
			throw new Error('expected a message group')
		}
		expect(second.showTime).toBe(true)
	})

	it('系统提示按顺序出现并打断分组', () => {
		const items = buildTimeline([
			text('1', a, 0),
			notice('n1', '乙 加入了聊天'),
			text('2', a, 60_000),
		])
		expect(items.map((item) => item.kind)).toEqual(['group', 'notice', 'group'])
		const noticeItem = items[1]
		if (noticeItem.kind !== 'notice') {
			throw new Error('expected a notice')
		}
		expect(noticeItem.text).toBe('乙 加入了聊天')
		const second = items[2]
		if (second.kind !== 'group') {
			throw new Error('expected a message group')
		}
		expect(second.showTime).toBe(false)
		expect(second.messages).toHaveLength(1)
	})
})

describe('formatDivider', () => {
	it('当天只显示时分，跨天带日期', () => {
		const now = new Date(2026, 11, 13, 15, 0).getTime()
		expect(formatDivider(new Date(2026, 11, 13, 14, 32).getTime(), now)).toBe(
			'14:32',
		)
		expect(formatDivider(new Date(2026, 11, 12, 9, 5).getTime(), now)).toBe(
			'12月12日 09:05',
		)
	})
})

describe('countChars', () => {
	it('按 code point 数字数', () => {
		expect(countChars('你好')).toBe(2)
		expect(countChars('😀')).toBe(1)
	})
})
