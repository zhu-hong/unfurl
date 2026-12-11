/** 播放列表里的一条可播放记录。 */
export interface Episode {
	name: string
	url: string
}

const PLAYLIST_TIMEOUT_MS = 10_000
/** 未知地址最多读这么多内容用于识别，超出就按媒体地址处理。 */
const SNIFF_LIMIT_BYTES = 4 * 1024 * 1024
/** HLS 清单的 MIME；没有扩展名的地址都按它处理。 */
export const HLS_MIME = 'application/vnd.apple.mpegurl'
/** 浏览器原生就能播的视频容器，按扩展名给 MIME。 */
const NATIVE_MEDIA_TYPES: Record<string, string> = {
	'.mp4': 'video/mp4',
	'.m4v': 'video/mp4',
	'.mov': 'video/quicktime',
	'.webm': 'video/webm',
}
/** 可直接交给播放器的后缀：HLS 清单和原生视频，必须和上面的表保持一致。 */
const DIRECT_MEDIA_PATTERN = /\.(m3u8|mp4|m4v|mov|webm)$/i

/**
 * 地址是扩展列表还是直接交给播放器的媒体地址。
 * - `.m3u` 一定是扩展列表（订阅导出的就是它）；
 * - 本机 `/api/` 接口返回播放器要的地址，不再多拉一次；
 * - 其余按扩展名判断，认不出来的按扩展列表处理，交给调用方嗅探内容。
 */
export function classifySource(url: URL): 'playlist' | 'media' {
	if (url.pathname.toLowerCase().endsWith('.m3u')) return 'playlist'
	if (url.pathname.startsWith('/api/')) return 'media'
	return DIRECT_MEDIA_PATTERN.test(url.pathname) ? 'media' : 'playlist'
}

/**
 * 播放器该按什么类型加载这个地址：带原生视频后缀的走浏览器直放，
 * 其余（HLS 清单、本机接口、没后缀的地址）都交给 hls.js。
 */
export function mediaTypeFor(url: URL): { type: string; hls: boolean } {
	const pathname = url.pathname.toLowerCase()
	const extension = pathname.slice(pathname.lastIndexOf('.'))
	const type = NATIVE_MEDIA_TYPES[extension]
	if (type) return { type, hls: false }
	return { type: HLS_MIME, hls: true }
}

/** 按引号外的第一个逗号切出集名：属性里的逗号不是分隔符。 */
function extinfName(line: string): string {
	let quoted = false
	for (let index = 0; index < line.length; index += 1) {
		const char = line[index]
		if (char === '"') {
			quoted = !quoted
			continue
		}
		if (char === ',' && !quoted) return line.slice(index + 1).trim()
	}
	return ''
}

/** 解析订阅导出的扩展 m3u，忽略不认识的标签。 */
export function parseEpisodes(text: string, base: URL): Episode[] {
	const episodes: Episode[] = []
	let pendingName = ''

	for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
		const line = rawLine.trim()
		if (!line) continue

		if (line.startsWith('#EXTINF:')) {
			pendingName = extinfName(line)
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

// 只读前 limit 字节，避免把没后缀的直播地址整段拉下来。
async function readTextHead(
	response: Response,
	limit: number,
): Promise<{ text: string; cut: boolean }> {
	if (!response.body) {
		return { text: await response.text(), cut: false }
	}

	const reader = response.body.getReader()
	const decoder = new TextDecoder()
	let text = ''
	let size = 0

	try {
		while (size < limit) {
			const { done, value } = await reader.read()
			if (done) break
			size += value.byteLength
			text += decoder.decode(value, { stream: true })
		}
		text += decoder.decode()
	} finally {
		void reader.cancel().catch(() => undefined)
	}

	return { text, cut: size >= limit }
}

/**
 * 把页面参数里的地址解析成可播放的 source。扩展列表先拉下来判断是选集
 * 列表还是 HLS 清单；直接媒体地址不再多拉一次。
 */
export async function resolveSource(
	rawURL: string,
	signal?: AbortSignal,
): Promise<{
	playlistURL: string
	episodes?: Episode[]
}> {
	let url: URL
	try {
		url = new URL(rawURL, location.href)
	} catch (error) {
		throw new Error('播放地址无效', { cause: error })
	}
	// 播放列表菜单已经拦过一次，页面参数也要拦：别的协议交给播放器只会报网络错误。
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		throw new Error('只支持 http 或 https 地址')
	}

	if (classifySource(url) === 'media') {
		return { playlistURL: url.toString() }
	}

	const controller = new AbortController()
	const timer = window.setTimeout(() => controller.abort(), PLAYLIST_TIMEOUT_MS)
	// 换源时上一份请求已经没有意义，和超时共用一个 controller。
	const abortFromCaller = () => controller.abort()
	if (signal?.aborted) controller.abort()
	else signal?.addEventListener('abort', abortFromCaller, { once: true })

	try {
		let response: Response
		try {
			response = await fetch(url, { signal: controller.signal })
		} catch (error) {
			const message = signal?.aborted
				? '播放列表请求已取消'
				: controller.signal.aborted
					? '播放列表请求超时，请检查网络'
					: '播放列表请求失败，请检查网络或地址'
			throw new Error(message, { cause: error })
		}

		if (!response.ok) {
			throw new Error(`播放列表请求失败（HTTP ${response.status}）`)
		}

		let head: { text: string; cut: boolean }
		try {
			head = await readTextHead(response, SNIFF_LIMIT_BYTES)
		} catch (error) {
			const message = signal?.aborted
				? '播放列表请求已取消'
				: controller.signal.aborted
					? '播放列表读取超时，请检查网络'
					: '播放列表读取失败'
			throw new Error(message, { cause: error })
		}
		const { text, cut } = head

		// 有些服务把 HLS 清单挂在 .m3u 路径下，按清单直接播放。
		if (/#EXT-X-/.test(text)) {
			return { playlistURL: url.toString() }
		}

		// 读满上限还没看到清单标记，基本可以判定不是播放列表。
		if (cut) {
			throw new Error('这个地址不是播放列表，也不是 HLS 清单')
		}

		const episodes = parseEpisodes(text, url)
		if (episodes.length === 0) {
			throw new Error('播放列表里没有可播放的条目')
		}
		return { playlistURL: url.toString(), episodes }
	} finally {
		window.clearTimeout(timer)
		signal?.removeEventListener('abort', abortFromCaller)
	}
}
