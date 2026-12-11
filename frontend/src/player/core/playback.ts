import { mustQuery } from '../shared/dom'
import { releasePlayerControls } from '../ui/controls'
import { hideNotice, isNoticeError, showError } from '../ui/notice'
import { HLS_MIME, mediaTypeFor } from './playlist'
import { writeSavedEpisode } from './resume'

interface SourceConfig {
	src: string
	type: string
	preferPlayback?: 'mse' | 'native'
	engine?: {
		hlsJs: {
			subtitleDisplay: boolean
			enableWebVTT: boolean
			enableIMSC1: boolean
			enableCEA708Captions: boolean
		}
	}
}

export interface HlsVideo extends HTMLElement {
	source: SourceConfig | null
	videoWidth: number
	videoHeight: number
	currentTime: number
	duration: number
	ended: boolean
	readyState: number
	streamType: 'on-demand' | 'live' | 'unknown'
	error: MediaError | null
	paused: boolean
	play(): Promise<void>
}

/** 只声明页面用到的 hlsjs-video 成员；source 的 type 由地址决定。 */
export const video = mustQuery<HlsVideo>('hlsjs-video')

export interface PlayEpisodeOptions {
	force?: boolean
	startTime?: number
	playlistURL?: string
}

/** 正在播放的条目；续播只认这个快照，避免换源瞬间写错条目。 */
export interface PlaybackTarget {
	playlistURL: string
	episodeURL: string
}

/** 换 source 后到元数据或错误到达前的时间窗，期间不落盘。 */
const MEDIA_SWITCH_WINDOW_MS = 15_000
/** 一直没开始播放（自动播放被拦、用户停在开头）多久后停止无画面检测。 */
const NO_PLAYBACK_STALL_MS = 10_000

// 不走字幕：hls.js 不再解析 WebVTT / IMSC1 / CEA-708，UI 也不会出现字幕入口。
const SUBTITLE_OFF = {
	subtitleDisplay: false,
	enableWebVTT: false,
	enableIMSC1: false,
	enableCEA708Captions: false,
}

let playbackRequest = 0
let activeTarget: PlaybackTarget | null = null
let mediaSwitchUntil = 0
let metadataPlayHandler: (() => void) | null = null
let resumeHandler: (() => void) | null = null
let noVideoTimer: number | null = null
let lastSavedAt = 0

/** 当前在播的条目，换源失败时标题和重试要用。 */
export function getPlaybackTarget(): PlaybackTarget | null {
	return activeTarget
}

/** 错误已经落地，换源窗口结束，后续事件可以正常写续播点。 */
export function clearMediaSwitchWindow(): void {
	mediaSwitchUntil = 0
}

/** 是否还在换 source 后、元数据到达前的时间窗里。 */
export function isMediaSwitching(): boolean {
	return Date.now() < mediaSwitchUntil
}

/** 直播不记播放位置；HLS 的 streamType 优先，duration 兜底。 */
function isLiveStream(): boolean {
	return (
		video.streamType === 'live' || video.duration === Number.POSITIVE_INFINITY
	)
}

/** 播放中每 5 秒、暂停/切集/隐藏页面时落盘。 */
export function savePosition(force = false): void {
	const target = activeTarget
	if (!target || !target.playlistURL || !target.episodeURL) return
	// 换源后旧媒体可能补发 pause/ended，别把旧进度写进新条目。
	if (Date.now() < mediaSwitchUntil) return
	if (isLiveStream()) return
	if (!video.ended && video.readyState < 1) return
	// 换集时旧视频会先 pause 到 0，别用它覆盖已保存的续播点。
	if (!video.ended && video.currentTime <= 0) return

	const now = Date.now()
	if (!force && now - lastSavedAt < 5_000) return

	lastSavedAt = now
	const time = video.ended ? 0 : video.currentTime
	writeSavedEpisode(target.playlistURL, target.episodeURL, time)
}

function stopNoVideoWatch(): void {
	if (noVideoTimer !== null) {
		window.clearInterval(noVideoTimer)
		noVideoTimer = null
	}
}

/** 声音在走但视频轨一直没解出来时给可读提示，避免只有声音的黑屏。 */
function startNoVideoWatch(request: number): void {
	stopNoVideoWatch()
	let playingFor = 0
	let stalledFor = 0

	noVideoTimer = window.setInterval(() => {
		if (request !== playbackRequest) {
			stopNoVideoWatch()
			return
		}
		if (video.error || video.videoWidth > 0) {
			stopNoVideoWatch()
			return
		}
		if (video.currentTime < 1) {
			// 自动播放被拦或用户停在开头时没有解码，别让定时器空转；播放后重启。
			stalledFor = video.paused ? stalledFor + 500 : 0
			if (stalledFor >= NO_PLAYBACK_STALL_MS) stopNoVideoWatch()
			return
		}

		stalledFor = 0
		playingFor += 500
		if (playingFor < 4_000) return

		stopNoVideoWatch()
		console.error('播放器没有视频画面', {
			width: video.videoWidth,
			duration: video.duration,
			streamType: video.streamType,
		})
		showError(
			'播放异常：没有视频画面',
			[
				'当前环境无法解码这个视频，音频仍在播放。',
				'可能是 H.265/HEVC 或 4K 编码不受支持。',
				activeTarget ? `地址：${activeTarget.episodeURL}` : '',
			]
				.filter(Boolean)
				.join('\n'),
		)
	}, 500)
}

/** 自动播放被拦或用户暂停后，无画面检测自己停了；真正播起来再恢复。 */
export function resumeNoVideoWatch(): void {
	if (activeTarget && noVideoTimer === null) {
		startNoVideoWatch(playbackRequest)
	}
}

/** 原生能直放的视频给对应 MIME，其余按 HLS 交给 hls.js。 */
function describeMediaSource(rawURL: string): { type: string; hls: boolean } {
	try {
		return mediaTypeFor(new URL(rawURL, location.href))
	} catch (error) {
		console.warn('播放地址无法解析，按 HLS 处理', rawURL, error)
		return { type: HLS_MIME, hls: true }
	}
}

/** 切换 source 并尝试播放；自动播放被浏览器拦截时保留中央播放按钮。 */
export function playEpisode(
	episodeURL: string,
	options: PlayEpisodeOptions = {},
): void {
	stopNoVideoWatch()

	const {
		force = false,
		startTime = 0,
		playlistURL = activeTarget?.playlistURL ?? '',
	} = options
	activeTarget = { playlistURL, episodeURL }
	mediaSwitchUntil = Date.now() + MEDIA_SWITCH_WINDOW_MS
	// 重试同一地址时先清空 source，否则 v10 会认为结构相同而跳过重新加载。
	if (force) video.source = null

	const request = ++playbackRequest
	const attempt = () => {
		if (request !== playbackRequest) return
		video.play().catch((error: unknown) => {
			// 换集/换源打断了上一次播放尝试，它的失败不该影响新的加载提示。
			if (request !== playbackRequest) return
			if (error instanceof DOMException) {
				if (error.name === 'AbortError') return
				// 自动播放被拦：收起加载提示，让中央播放按钮露出来。
				if (error.name === 'NotAllowedError') {
					if (!isNoticeError()) hideNotice()
					releasePlayerControls()
					return
				}
			}
			console.error('播放失败', error)
			if (video.error) return

			const reason =
				error instanceof Error
					? `${error.name}: ${error.message}`
					: String(error)
			showError(
				'播放失败：无法开始播放',
				`地址：${episodeURL}\n原因：${reason}`,
				() =>
					playEpisode(episodeURL, {
						force: true,
						startTime: startTime || video.currentTime,
						playlistURL,
					}),
			)
		})
	}

	if (resumeHandler) {
		video.removeEventListener('loadedmetadata', resumeHandler)
		resumeHandler = null
	}
	if (startTime > 0) {
		resumeHandler = () => {
			resumeHandler = null
			if (request !== playbackRequest || isLiveStream()) return
			const duration = video.duration
			if (
				Number.isFinite(duration) &&
				startTime >= 5 &&
				startTime < duration - 3
			) {
				video.currentTime = startTime
			}
		}
		video.addEventListener('loadedmetadata', resumeHandler, { once: true })
	}

	// hls.js 要等清单和首段就绪；直接 play 可能被加载过程打断，元数据到了再补一次。
	if (metadataPlayHandler) {
		video.removeEventListener('loadedmetadata', metadataPlayHandler)
	}
	metadataPlayHandler = attempt
	video.addEventListener('loadedmetadata', attempt, { once: true })

	const source = describeMediaSource(episodeURL)
	video.source = source.hls
		? {
				src: episodeURL,
				type: source.type,
				preferPlayback: 'mse',
				engine: { hlsJs: SUBTITLE_OFF },
			}
		: { src: episodeURL, type: source.type }

	attempt()
	startNoVideoWatch(request)
}
