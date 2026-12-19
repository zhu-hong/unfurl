import { describe, expect, it } from 'vitest'
import { formatBytes } from './bytes'

describe('formatBytes', () => {
	it('按 1024 进制换单位并去掉多余的 .0', () => {
		expect(formatBytes(0)).toBe('0 B')
		expect(formatBytes(-1)).toBe('0 B')
		expect(formatBytes(Number.NaN)).toBe('0 B')
		expect(formatBytes(1023)).toBe('1023 B')
		expect(formatBytes(1024)).toBe('1 KB')
		expect(formatBytes(1536)).toBe('1.5 KB')
		expect(formatBytes(1024 * 1024)).toBe('1 MB')
		expect(formatBytes(1024 * 1024 * 1.2)).toBe('1.2 MB')
		expect(formatBytes(1024 ** 3)).toBe('1 GB')
		expect(formatBytes(1024 ** 4)).toBe('1 TB')
		expect(formatBytes(1024 ** 5)).toBe('1024 TB')
		expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB')
	})
})
