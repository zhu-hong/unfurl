const LAST_EPISODE_PREFIX = 'unfurl.player.last:'

export interface SavedEpisode {
	url: string
	time: number
}

/** 读取某个播放列表上次播到哪一集、哪个位置。 */
export function readSavedEpisode(playlistURL: string): SavedEpisode | null {
	try {
		const raw = localStorage.getItem(LAST_EPISODE_PREFIX + playlistURL)
		if (!raw) return null

		try {
			const parsed = JSON.parse(raw) as Partial<SavedEpisode> | null
			if (parsed && typeof parsed.url === 'string') {
				const time =
					typeof parsed.time === 'number' && Number.isFinite(parsed.time)
						? Math.max(0, parsed.time)
						: 0
				return { url: parsed.url, time }
			}
		} catch {
			// 旧格式直接存的是选集 URL，下面按纯 URL 兼容。
		}

		return { url: raw, time: 0 }
	} catch (error) {
		console.warn('读取上次播放位置失败', error)
		return null
	}
}

/** 写入上次播放位置；直播和时间无效的情况由调用方过滤。 */
export function writeSavedEpisode(
	playlistURL: string,
	episodeURL: string,
	time: number,
): void {
	try {
		const saved: SavedEpisode = {
			url: episodeURL,
			time: Math.max(0, Math.floor(time)),
		}
		localStorage.setItem(
			LAST_EPISODE_PREFIX + playlistURL,
			JSON.stringify(saved),
		)
	} catch (error) {
		console.warn('保存播放位置失败', error)
	}
}
