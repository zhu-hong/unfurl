import { IPTV_PLAYLIST_URL } from '../config/iptv'

/** 去广告播放地址：真正的源在 url 参数里。 */
const ADBLOCK_PLAYLIST_PATH = '/api/bf/adblock/playlist'
/** 订阅导出的播放列表地址：/api/bf/subscriptions/<id>/playlist.m3u */
const SUBSCRIPTION_PLAYLIST_PATH =
	/^\/api\/bf\/subscriptions\/([^/]+)\/playlist\.m3u$/
/** 标题里展示的地址最多这么长。 */
const LABEL_LIMIT = 60

export interface SourceTitle {
	/** 标题前缀。订阅列表要等订阅名，拿不到时为空。 */
	label: string
	/** 订阅导出的播放列表地址里的订阅 id。 */
	subscriptionID: string | null
}

function decodeSubscriptionID(segment: string): string | null {
	try {
		return decodeURIComponent(segment)
	} catch (error) {
		console.warn('订阅地址里的 id 无法解码', segment, error)
		return null
	}
}

/** 主机加路径，用来描述认不出来的地址。 */
function describeURL(url: URL): string {
	const text = `${url.host}${url.pathname}`.replace(/\/+$/, '')
	if (text.length <= LABEL_LIMIT) return text
	return `${text.slice(0, LABEL_LIMIT - 1)}…`
}

/**
 * 标题里的来源部分。订阅列表先留空，等订阅名拿到再补；IPTV 是固定项；
 * 去广告地址用里面那个源来显示，其余地址直接用自己。
 */
export function describeSourceURL(url: URL): SourceTitle {
	const match = url.pathname.match(SUBSCRIPTION_PLAYLIST_PATH)
	const subscriptionID = match?.[1] ? decodeSubscriptionID(match[1]) : null
	if (subscriptionID) return { label: '', subscriptionID }
	if (url.href === IPTV_PLAYLIST_URL) {
		return { label: 'IPTV', subscriptionID: null }
	}

	if (url.pathname === ADBLOCK_PLAYLIST_PATH) {
		const inner = url.searchParams.get('url')
		if (inner) {
			try {
				return { label: describeURL(new URL(inner)), subscriptionID: null }
			} catch (error) {
				console.warn('去广告地址里的源地址无法解析', inner, error)
			}
		}
	}

	return { label: describeURL(url), subscriptionID: null }
}

/** 拼「来源 · 当前项」，两边都可能为空，全空时回退到「播放器」。 */
export function composeTitle(label: string, item: string): string {
	const parts = [label.trim(), item.trim()].filter(Boolean)
	return parts.length > 0 ? parts.join(' · ') : '播放器'
}
