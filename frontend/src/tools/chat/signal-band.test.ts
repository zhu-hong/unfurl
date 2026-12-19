import { describe, expect, it } from 'vitest'
import { signalLevel, signalPhase } from './signal-band'

describe('signalPhase', () => {
	it('断开时始终 off', () => expect(signalPhase('closed', 8)).toBe('off'))
	it('连接中与重连中是 flowing', () => {
		expect(signalPhase('connecting', 0)).toBe('flowing')
		expect(signalPhase('reconnecting', 10)).toBe('flowing')
	})
	it('已连接按草稿区分 idle / active', () => {
		expect(signalPhase('open', 0)).toBe('idle')
		expect(signalPhase('open', 1)).toBe('active')
	})
})

describe('signalLevel', () => {
	it('零草稿为 0，随字数单调上升，且封顶 1', () => {
		expect(signalLevel(0)).toBe(0)
		const levels = [1, 20, 200, 2000].map(signalLevel)
		expect(levels).toEqual([...levels].sort((a, b) => a - b))
		expect(levels.at(-1)).toBeLessThanOrEqual(1)
		expect(signalLevel(9999)).toBe(1)
	})
})
