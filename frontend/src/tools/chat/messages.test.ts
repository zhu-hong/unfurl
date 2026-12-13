import { describe, expect, it } from 'vitest'
import type { ChatMember, ChatMessage } from '../../lib/chat'
import {
	countChars,
	formatDivider,
	GROUP_GAP_MS,
	groupMessages,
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

describe('groupMessages', () => {
	it('同一发送者 5 分钟内合成一组', () => {
		const groups = groupMessages([text('1', a, 0), text('2', a, 60_000)])
		expect(groups).toHaveLength(1)
		expect(groups[0].showTime).toBe(true)
		expect(groups[0].messages).toHaveLength(2)
	})

	it('换发送者开新组但不重复时间分隔', () => {
		const groups = groupMessages([text('1', a, 0), text('2', b, 60_000)])
		expect(groups.map((group) => group.from.id)).toEqual(['a', 'b'])
		expect(groups[0].showTime).toBe(true)
		expect(groups[1].showTime).toBe(false)
	})

	it('间隔满 5 分钟开新组并显示时间', () => {
		const groups = groupMessages([text('1', a, 0), text('2', a, GROUP_GAP_MS)])
		expect(groups).toHaveLength(2)
		expect(groups[1].showTime).toBe(true)
	})

	it('文件帧不进入分组', () => {
		const file: ChatMessage = {
			id: 'f',
			from: a,
			ts: 0,
			kind: 'file',
			file: {
				name: 'a.png',
				size: 1,
				mime: 'image/png',
				url: 'https://example.com/a.png',
			},
		}
		expect(groupMessages([file])).toEqual([])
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
