/** 订阅导出的播放列表地址：/api/bf/subscriptions/<id>/playlist.m3u */
const SUBSCRIPTION_PLAYLIST_PATH =
	/^\/api\/bf\/subscriptions\/([^/]+)\/playlist\.m3u$/

/**
 * 从订阅导出的播放列表地址里取出订阅 id，认不出来返回 null。
 * 播放器标题和播放列表菜单都用它判断「这是订阅列表，只是名字还没到」。
 */
export function subscriptionIDFromPlaylistURL(url: URL): string | null {
	const match = url.pathname.match(SUBSCRIPTION_PLAYLIST_PATH)
	if (!match?.[1]) return null

	try {
		return decodeURIComponent(match[1])
	} catch (error) {
		console.warn('订阅地址里的 id 无法解码', url.toString(), error)
		return null
	}
}
