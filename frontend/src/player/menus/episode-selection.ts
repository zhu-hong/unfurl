import type { Episode } from '../core/playlist'

export interface IndexedEpisode {
	episode: Episode
	index: number
}

export interface EpisodeSelection {
	items: IndexedEpisode[]
	total: number
	truncated: boolean
}

/** 一次最多渲染多少条，搜索和空查询都受这个上限约束。 */
export const RENDER_LIMIT = 100
/** 空查询时以当前集为中心，前后各留多少集。 */
const WINDOW_RADIUS = 30

/**
 * 只选出一部分集数挂到 DOM。空查询显示当前集附近的一段，避免几百上千集
 * 一次性建满节点；有查询时按名称和序号过滤，最多返回 RENDER_LIMIT 条。
 */
export function selectEpisodes(
	episodes: Episode[],
	currentIndex: number,
	query: string,
): EpisodeSelection {
	const keyword = query.trim()

	if (!keyword) {
		const showAll = episodes.length <= RENDER_LIMIT
		const windowSize = WINDOW_RADIUS * 2 + 1
		const start = showAll
			? 0
			: Math.min(
					Math.max(0, currentIndex - WINDOW_RADIUS),
					Math.max(0, episodes.length - windowSize),
				)
		const end = showAll
			? episodes.length
			: Math.min(episodes.length, start + windowSize)

		return {
			items: episodes
				.slice(start, end)
				.map((episode, offset) => ({ episode, index: start + offset })),
			total: episodes.length,
			truncated: !showAll,
		}
	}

	const lower = keyword.toLowerCase()
	const numeric = /^\d+$/.test(keyword) ? Number(keyword) : 0
	const items: IndexedEpisode[] = []
	let total = 0

	for (const [index, episode] of episodes.entries()) {
		const byNumber = numeric > 0 && index + 1 === numeric
		if (!byNumber && !episode.name.toLowerCase().includes(lower)) continue

		total += 1
		if (items.length < RENDER_LIMIT) items.push({ episode, index })
	}

	return { items, total, truncated: total > RENDER_LIMIT }
}
