import { describe, expect, it } from 'vitest'
import { selectEpisodes } from './episode-selection'

const episodes = Array.from({ length: 300 }, (_, index) => ({
	name: `第 ${index + 1} 集`,
	url: `http://e/${index}`,
}))

describe('selectEpisodes', () => {
	it('没有关键词时全部返回', () => {
		const result = selectEpisodes(episodes, '')
		expect(result).toHaveLength(300)
		expect(result[0]?.index).toBe(0)
		expect(result.at(-1)?.index).toBe(299)
	})

	it('按序号搜索', () => {
		const result = selectEpisodes(episodes, '128')
		expect(result.map((item) => item.index)).toEqual([127])
	})

	it('按名称搜索且不区分大小写', () => {
		const list = [
			{ name: 'Pilot', url: 'http://e/1' },
			{ name: 'pilot 2', url: 'http://e/2' },
			{ name: 'Other', url: 'http://e/3' },
		]
		const result = selectEpisodes(list, 'PILOT')
		expect(result.map((item) => item.index)).toEqual([0, 1])
	})

	it('没有匹配时返回空列表', () => {
		expect(selectEpisodes(episodes, '找不到')).toEqual([])
	})
})
