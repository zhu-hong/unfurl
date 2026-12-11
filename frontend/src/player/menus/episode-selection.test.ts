import { describe, expect, it } from 'vitest'
import { RENDER_LIMIT, selectEpisodes } from './episode-selection'

const episodes = Array.from({ length: 300 }, (_, index) => ({
	name: `第 ${index + 1} 集`,
	url: `http://e/${index}`,
}))

describe('selectEpisodes', () => {
	it('集数不多时全部返回', () => {
		const result = selectEpisodes(episodes.slice(0, 20), 0, '')
		expect(result.items).toHaveLength(20)
		expect(result.total).toBe(20)
		expect(result.truncated).toBe(false)
	})

	it('集数多时以当前集为中心截取', () => {
		const result = selectEpisodes(episodes, 150, '')
		expect(result.items).toHaveLength(61)
		expect(result.items[0]?.index).toBe(120)
		expect(result.truncated).toBe(true)
	})

	it('当前集靠后时窗口贴住末尾', () => {
		const result = selectEpisodes(episodes, 299, '')
		expect(result.items.at(-1)?.index).toBe(299)
		expect(result.items).toHaveLength(61)
	})

	it('按序号搜索', () => {
		const result = selectEpisodes(episodes, 0, '128')
		expect(result.items.map((item) => item.index)).toEqual([127])
		expect(result.total).toBe(1)
	})

	it('按名称搜索且不区分大小写', () => {
		const list = [
			{ name: 'Pilot', url: 'http://e/1' },
			{ name: 'pilot 2', url: 'http://e/2' },
			{ name: 'Other', url: 'http://e/3' },
		]
		const result = selectEpisodes(list, 0, 'PILOT')
		expect(result.items.map((item) => item.index)).toEqual([0, 1])
	})

	it('结果超过上限时标记截断', () => {
		const result = selectEpisodes(episodes, 0, '集')
		expect(result.items).toHaveLength(RENDER_LIMIT)
		expect(result.total).toBe(300)
		expect(result.truncated).toBe(true)
	})
})
