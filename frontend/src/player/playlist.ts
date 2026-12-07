/** 播放列表里的一条可播放记录。 */
export interface Episode {
	name: string
	url: string
}

const PLAYLIST_TIMEOUT_MS = 10_000

/** 解析订阅导出的扩展 m3u，忽略不认识的标签。 */
export function parseEpisodes(text: string, base: URL): Episode[] {
	const episodes: Episode[] = []
	let pendingName = ''

	for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
		const line = rawLine.trim()
		if (!line) continue

		if (line.startsWith('#EXTINF:')) {
			const comma = line.indexOf(',')
			pendingName = comma >= 0 ? line.slice(comma + 1).trim() : ''
			continue
		}
		if (line.startsWith('#')) continue

		let url: string
		try {
			url = new URL(line, base).toString()
		} catch (error) {
			console.warn('忽略无法解析的选集地址', line, error)
			continue
		}

		episodes.push({ name: pendingName || `第 ${episodes.length + 1} 集`, url })
		pendingName = ''
	}

	return episodes
}

function isPlaylistURL(url: URL): boolean {
	return url.pathname.toLowerCase().endsWith('.m3u')
}

/**
 * 把页面参数里的地址解析成可播放的 source。`.m3u` 先拉下来判断是
 * 扩展选集列表还是 HLS 清单；其它地址直接当媒体地址。
 */
export async function resolveSource(rawURL: string): Promise<{
	playlistURL: string
	episodes?: Episode[]
}> {
	let url: URL
	try {
		url = new URL(rawURL, location.href)
	} catch (error) {
		throw new Error('播放地址无效', { cause: error })
	}

	if (!isPlaylistURL(url)) {
		return { playlistURL: url.toString() }
	}

	const controller = new AbortController()
	const timer = window.setTimeout(() => controller.abort(), PLAYLIST_TIMEOUT_MS)

	try {
		let response: Response
		try {
			response = await fetch(url, { signal: controller.signal })
		} catch (error) {
			const message = controller.signal.aborted
				? '播放列表请求超时，请检查网络'
				: '播放列表请求失败，请检查网络或地址'
			throw new Error(message, { cause: error })
		}

		if (!response.ok) {
			throw new Error(`播放列表请求失败（HTTP ${response.status}）`)
		}

		let text: string
		try {
			text = await response.text()
		} catch (error) {
			const message = controller.signal.aborted
				? '播放列表读取超时，请检查网络'
				: '播放列表读取失败'
			throw new Error(message, { cause: error })
		}

		// 有些服务把 HLS 清单挂在 .m3u 路径下，按清单直接播放。
		if (/#EXT-X-/.test(text)) {
			return { playlistURL: url.toString() }
		}

		const episodes = parseEpisodes(text, url)
		if (episodes.length === 0) {
			throw new Error('播放列表里没有可播放的条目')
		}
		return { playlistURL: url.toString(), episodes }
	} finally {
		window.clearTimeout(timer)
	}
}
