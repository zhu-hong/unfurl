import { describe, expect, it } from 'vitest'
import { filterSettingsSections } from './filter-sections'

const sections = [
	{ id: 'appearance' },
	{ id: 'profile' },
	{ id: 'cache', wailsOnly: true },
]

describe('filterSettingsSections', () => {
	it('浏览器页面隐藏 wailsOnly 分类', () => {
		expect(filterSettingsSections(sections, false).map((s) => s.id)).toEqual([
			'appearance',
			'profile',
		])
	})

	it('Wails 窗口显示 wailsOnly 分类', () => {
		expect(filterSettingsSections(sections, true).map((s) => s.id)).toEqual([
			'appearance',
			'profile',
			'cache',
		])
	})
})
