import type { Episode } from '../core/playlist'

export interface IndexedEpisode {
	episode: Episode
	index: number
}

/**
 * 按关键词选出要显示的集数；没有关键词就全部返回。
 * 搜索框只在集数超过阈值时出现，列表本身不再截断。
 */
export function selectEpisodes(
	episodes: Episode[],
	query: string,
): IndexedEpisode[] {
	const keyword = query.trim()
	if (!keyword) {
		return episodes.map((episode, index) => ({ episode, index }))
	}

	const lower = keyword.toLowerCase()
	const numeric = /^\d+$/.test(keyword) ? Number(keyword) : 0
	const items: IndexedEpisode[] = []

	for (const [index, episode] of episodes.entries()) {
		const byNumber = numeric > 0 && index + 1 === numeric
		if (!byNumber && !episode.name.toLowerCase().includes(lower)) continue
		items.push({ episode, index })
	}

	return items
}
