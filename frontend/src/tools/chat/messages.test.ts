import { describe, expect, it } from 'vitest'
import type { ChatMember, ChatMessage } from '../../lib/chat'
import {
	buildTimeline,
	countAfterEntry,
	countChars,
	FOLD_TEXT_CHARS,
	formatDivider,
	GROUP_GAP_MS,
	shouldFoldText,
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

describe('buildTimeline', () => {
	it('同一发送者 5 分钟内合成一组', () => {
		const items = buildTimeline([text('1', a, 0), text('2', a, 60_000)])
		expect(items).toHaveLength(1)
		const [item] = items
		expect(item.messages).toHaveLength(2)
	})

	it('时间线条目不再带系统提示类型', () => {
		const [item] = buildTimeline([text('1', a, 0)])
		expect('kind' in item).toBe(false)
	})

	it('换发送者开新组', () => {
		const items = buildTimeline([text('1', a, 0), text('2', b, 60_000)])
		expect(items.map((item) => item.from.id)).toEqual(['a', 'b'])
	})

	it('间隔满 5 分钟开新组', () => {
		const items = buildTimeline([text('1', a, 0), text('2', a, GROUP_GAP_MS)])
		expect(items).toHaveLength(2)
	})

	it('文件消息进入时间线，和同发送者的文本合组', () => {
		const file = fileMessage('f', a, 60_000)
		const items = buildTimeline([text('1', a, 0), file])
		expect(items).toHaveLength(1)
		const [item] = items
		expect(item.messages.map((message) => message.kind)).toEqual([
			'text',
			'file',
		])
	})

	it('不同发送者的文件消息开新组', () => {
		const items = buildTimeline([text('1', a, 0), fileMessage('f', b, 60_000)])
		expect(items.map((item) => item.from.id)).toEqual(['a', 'b'])
		const second = items[1]
		expect(second.messages[0].kind).toBe('file')
	})

	it('文件消息间隔满 5 分钟开新组', () => {
		const items = buildTimeline([
			fileMessage('f1', a, 0),
			fileMessage('f2', a, GROUP_GAP_MS),
		])
		expect(items).toHaveLength(2)
	})

	it('按组末最后一条消息取元信息时间', () => {
		const items = buildTimeline([text('1', a, 0), text('2', a, 60_000)])
		expect(items[0].messages.at(-1)?.ts).toBe(60_000)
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

describe('shouldFoldText', () => {
	it('超过 72 个字符才折叠', () => {
		expect(FOLD_TEXT_CHARS).toBe(72)
		expect(shouldFoldText('a'.repeat(72))).toBe(false)
		expect(shouldFoldText('a'.repeat(73))).toBe(true)
		expect(shouldFoldText('😀'.repeat(73))).toBe(true)
	})
})

describe('countAfterEntry', () => {
	const entries = [text('1', a, 0), text('2', a, 60_000), text('3', b, 120_000)]

	it('从 anchor 之后开始计数', () => {
		expect(countAfterEntry(entries, '1')).toBe(2)
		expect(countAfterEntry(entries, '2')).toBe(1)
		expect(countAfterEntry(entries, '3')).toBe(0)
	})

	it('anchor 被截断或不存在时计当前全部条目', () => {
		expect(countAfterEntry(entries, 'gone')).toBe(3)
	})

	it('没有 anchor 时不计', () => {
		expect(countAfterEntry(entries, null)).toBe(0)
	})
})
