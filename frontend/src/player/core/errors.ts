export interface HlsErrorData {
	type?: string
	details?: string
	fatal?: boolean
	reason?: string
	url?: string
	response?: { code?: number; url?: string; text?: string }
	frag?: { url?: string }
	level?: { url?: string }
	error?: { message?: string; name?: string }
	/** hls.js 把失败的请求对象放在这里，XHR 上带着响应正文。 */
	networkDetails?: unknown
}

export interface PlaybackError extends MediaError {
	context?: string
	data?: HlsErrorData
}

const MEDIA_ERROR_CODES: Record<number, string> = {
	1: 'MEDIA_ERR_ABORTED',
	2: 'MEDIA_ERR_NETWORK',
	3: 'MEDIA_ERR_DECODE',
	4: 'MEDIA_ERR_SRC_NOT_SUPPORTED',
	5: 'MEDIA_ERR_ENCRYPTED',
	100: 'MEDIA_ERR_CUSTOM',
}

const MEDIA_ERROR_LABELS: Record<number, string> = {
	1: '播放中止',
	2: '网络错误',
	3: '解码失败',
	4: '格式不支持',
	5: '解密失败',
	100: '播放失败',
}

const HLS_DETAIL_LABELS: Record<string, string> = {
	manifestLoadError: '清单加载失败',
	manifestLoadTimeOut: '清单加载超时',
	manifestParsingError: '清单解析失败',
	levelLoadError: '码率清单加载失败',
	levelLoadTimeOut: '码率清单加载超时',
	levelParsingError: '码率清单解析失败',
	fragLoadError: '分片加载失败',
	fragLoadTimeOut: '分片加载超时',
	fragParsingError: '分片解析失败',
	bufferAppendError: '缓冲写入失败',
	bufferAddCodecError: '编码不支持',
	bufferIncompatibleCodecsError: '编码不兼容',
	bufferStalledError: '缓冲卡住',
	audioTrackLoadError: '音轨加载失败',
	subtitleTrackLoadError: '字幕加载失败',
	keyLoadError: '密钥加载失败',
	keySystemError: 'DRM 错误',
	mediaError: '媒体错误',
	networkError: '网络错误',
	otherError: '其他错误',
}

/** 服务端消息太长时只留开头，避免提示被一整段 JSON 撑满。 */
const SERVER_MESSAGE_LIMIT = 200

function readResponseText(networkDetails: unknown): string {
	if (!networkDetails || typeof networkDetails !== 'object') return ''

	try {
		const text = (networkDetails as { responseText?: unknown }).responseText
		return typeof text === 'string' ? text : ''
	} catch (error) {
		// 分片用 arraybuffer 读，responseText 不可用。
		console.warn('错误响应的正文不可读', error)
		return ''
	}
}

/**
 * 从 hls.js 的 networkDetails 里读服务端返回的错误信封。本机接口失败时
 * 响应是 {"error":{"message":"..."}}，把 message 拿出来比只显示 HTTP 状态有用。
 */
export function serverMessageFromNetworkDetails(
	networkDetails: unknown,
): string {
	const text = readResponseText(networkDetails)
	if (text.trim() === '') return ''

	try {
		const body = JSON.parse(text) as { error?: { message?: unknown } }
		const message = body.error?.message
		return typeof message === 'string'
			? message.trim().slice(0, SERVER_MESSAGE_LIMIT)
			: ''
	} catch (error) {
		// CDN 的错误页是 HTML，正文没有可读信息，不往提示里塞。
		console.warn('错误响应正文不是 JSON，忽略服务端消息', error)
		return ''
	}
}

/** 把 MediaError / hls.js 错误翻成能定位问题的一行摘要加技术细节。 */
export function describePlaybackError(
	error: PlaybackError | null,
	sourceURL: string,
): { message: string; detail: string } {
	if (!error) {
		return {
			message: '播放失败',
			detail: sourceURL ? `播放地址：${sourceURL}` : '',
		}
	}

	const data = error.data
	const details = data?.details ?? error.context ?? ''
	const label =
		HLS_DETAIL_LABELS[details] ?? MEDIA_ERROR_LABELS[error.code] ?? '未知错误'
	const status = data?.response?.code
	const codeName = MEDIA_ERROR_CODES[error.code] ?? `MEDIA_ERR_${error.code}`
	const url =
		data?.url ??
		data?.response?.url ??
		data?.frag?.url ??
		data?.level?.url ??
		sourceURL
	const serverMessage = serverMessageFromNetworkDetails(data?.networkDetails)
	const reason =
		serverMessage || data?.error?.message || (data ? '' : error.message)
	const technical = [codeName, data?.type, details].filter(Boolean).join(' · ')

	return {
		message: `播放失败：${label}${status ? `（HTTP ${status}）` : ''}`,
		detail: [
			technical,
			url ? `地址：${url}` : '',
			reason && reason !== String(status) ? `原因：${reason}` : '',
		]
			.filter(Boolean)
			.join('\n'),
	}
}
