import { describe, expect, it } from 'vitest'
import { capabilityAllows } from './capabilities'

describe('capabilityAllows', () => {
	it('没有能力要求的工具直接显示', () => {
		expect(capabilityAllows(undefined)).toBe(true)
	})

	it('能力还没返回时隐藏平台专属工具', () => {
		expect(capabilityAllows(undefined, 'trackpad')).toBe(false)
	})

	it('能力为 true 时显示', () => {
		expect(capabilityAllows({ trackpad: true }, 'trackpad')).toBe(true)
	})

	it('能力为 false 时隐藏', () => {
		expect(capabilityAllows({ trackpad: false }, 'trackpad')).toBe(false)
	})
})
