import { describe, expect, it } from 'vitest'
import { appendCapped } from './chat-buffer'

describe('appendCapped', () => {
	it('缓冲只保留最后 limit 条', () => {
		expect(appendCapped([1, 2, 3], 4, 3)).toEqual([2, 3, 4])
	})
})
