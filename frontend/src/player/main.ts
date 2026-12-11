import './zh-cn'
import '@videojs/html/video/player'
import '@videojs/html/video/neutral-skin'
import '@videojs/html/media/hlsjs-video'
import { clearEpisodeMenu, mountEpisodeMenu } from './episode-menu'
import { type Episode, resolveSource } from './playlist'
import { injectShadowStyle } from './shadow-style'
import { mountSourceMenu } from './source-menu'
import { loadSubscriptions } from './subscriptions'
import { composeTitle, describeSourceURL } from './title'
import './title-bar'
import './player.css'

interface HlsErrorData {
	type?: string
	details?: string
	fatal?: boolean
	reason?: string
	url?: string
	response?: { code?: number; url?: string; text?: string }
	frag?: { url?: string }
	level?: { url?: string }
	error?: { message?: string; name?: string }
}

interface PlaybackError extends MediaError {
	context?: string
	data?: HlsErrorData
}

/**
 * 只声明页面用到的 hlsjs-video 成员。source 显式给 type，因为应用的
 * 去广告地址没有 .m3u8 后缀，引擎无法靠 URL 判断这是 HLS。
 */
interface PlayerStoreState {
	error: PlaybackError | null
}

interface PlayerStore {
	state: PlayerStoreState
	subscribe(callback: () => void): () => void
}

interface VideoPlayerElement extends HTMLElement {
	store: PlayerStore | null
}

interface HlsVideo extends HTMLElement {
	source: {
		src: string
		type: 'application/vnd.apple.mpegurl'
		preferPlayback: 'mse'
		engine: {
			hlsJs: {
				subtitleDisplay: boolean
				enableWebVTT: boolean
				enableIMSC1: boolean
				enableCEA708Captions: boolean
			}
		}
	} | null
	videoWidth: number
	videoHeight: number
	currentTime: number
	duration: number
	ended: boolean
	readyState: number
	streamType: 'on-demand' | 'live' | 'unknown'
	error: PlaybackError | null
	paused: boolean
	play(): Promise<void>
}

const LAST_EPISODE_PREFIX = 'unfurl.player.last:'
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

interface PlayEpisodeOptions {
	force?: boolean
	startTime?: number
	playlistURL?: string
}

/** 正在播放的条目；续播只认这个快照，避免换源瞬间写错条目。 */
interface PlaybackTarget {
	playlistURL: string
	episodeURL: string
}

interface SavedEpisode {
	url: string
	time: number
}

let playbackRequest = 0
let sourceRequest = 0
let currentSourceURL = ''
// 标题由「来源名 · 当前集名」拼出来，两边都可能暂时为空。
let sourceLabel = ''
let currentItemName = ''
let pageTitle = ''
let activeTarget: PlaybackTarget | null = null
// 换源期间旧媒体残留的 pause/ended 不写入新条目。
let mediaSwitchUntil = 0
// 解析新播放列表期间，旧选集菜单的点击直接忽略。
let sourceSwitching = false
let metadataPlayHandler: (() => void) | null = null
let resumeHandler: (() => void) | null = null
let controlsGuard: MutationObserver | null = null
let controlsHost: HTMLElement | null = null
let noVideoTimer: number | null = null
let lastSavedAt = 0
let lastFittedWidth = 0
let lastFittedHeight = 0
let fitting = false
let windowCentered = false

function mustQuery<T extends Element>(selector: string): T {
	const element = document.querySelector<T>(selector)
	if (!element) throw new Error(`播放器页面缺少 ${selector}`)
	return element
}

const video = mustQuery<HlsVideo>('hlsjs-video')
const app = mustQuery<HTMLElement>('#app')
const notice = mustQuery<HTMLElement>('#notice')
const noticeText = mustQuery<HTMLElement>('#notice .notice-text')
const noticeDetail = mustQuery<HTMLElement>('#notice .notice-detail')
const noticeRetry = mustQuery<HTMLButtonElement>('#notice-retry')

let wailsRuntime: Promise<typeof import('@wailsio/runtime')> | undefined
let retryAction: (() => void) | null = null

function showNotice(
	message: string,
	state: 'loading' | 'error' = 'loading',
	detail = '',
	retry?: () => void,
) {
	noticeText.textContent = message
	noticeDetail.textContent = detail
	noticeDetail.hidden = detail === ''
	retryAction = retry ?? null
	noticeRetry.hidden = !retry
	notice.dataset.state = state
	notice.hidden = false
}

function hideNotice() {
	notice.hidden = true
	noticeRetry.hidden = true
}

noticeRetry.addEventListener('click', () => {
	const action = retryAction
	if (!action) return
	retryAction = null
	showNotice('正在加载…')
	action()
})

/** 把 MediaError / hls.js 错误翻成能定位问题的一行摘要加技术细节。 */
function describePlaybackError(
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
	const reason = data?.error?.message ?? (data ? '' : error.message) ?? ''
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

function readSavedEpisode(playlistURL: string): SavedEpisode | null {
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

function writeSavedEpisode(
	playlistURL: string,
	episodeURL: string,
	time: number,
) {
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

/** 直播不记播放位置；HLS 的 streamType 优先，duration 兜底。 */
function isLiveStream(): boolean {
	return (
		video.streamType === 'live' || video.duration === Number.POSITIVE_INFINITY
	)
}

/** 播放中每 5 秒、暂停/切集/隐藏页面时落盘。 */
function savePosition(force = false) {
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

function stopNoVideoWatch() {
	if (noVideoTimer !== null) {
		window.clearInterval(noVideoTimer)
		noVideoTimer = null
	}
}

/** 页面标题和 Wails 原生窗口标题一起更新。 */
function setPageTitle(title: string) {
	if (title === pageTitle) return
	pageTitle = title
	document.title = title
	if (!hasWails) return

	void loadWailsRuntime()
		.then(({ Window }) => Window.SetTitle(title))
		.catch((error: unknown) => console.error('设置播放器窗口标题失败', error))
}

function updatePageTitle() {
	setPageTitle(composeTitle(sourceLabel, currentItemName))
}

/** 订阅名是异步拿的，回来后只更新仍然在播的那个源。 */
async function resolveSourceLabel(id: string, request: number) {
	try {
		const subscriptions = await loadSubscriptions()
		if (request !== sourceRequest) return

		const match = subscriptions.find((subscription) => subscription.id === id)
		if (!match) return
		sourceLabel = match.name
		updatePageTitle()
	} catch (error) {
		// 拿不到订阅名就只显示集名，不影响播放。
		console.warn('读取订阅名称失败', error)
	}
}

/** 换源时先切标题，订阅名回来后再补前缀。 */
function applySourceTitle(nextURL: string, request: number) {
	let url: URL
	try {
		url = new URL(nextURL, location.href)
	} catch (error) {
		console.warn('播放地址无法解析，标题保持原样', nextURL, error)
		return
	}

	const { label, subscriptionID } = describeSourceURL(url)
	sourceLabel = label
	currentItemName = ''
	updatePageTitle()
	if (subscriptionID) void resolveSourceLabel(subscriptionID, request)
}

/** 声音在走但视频轨一直没解出来时给可读提示，避免只有声音的黑屏。 */
function startNoVideoWatch(request: number) {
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
		showNotice(
			'播放异常：没有视频画面',
			'error',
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

/** 切换 source 并尝试播放；自动播放被浏览器拦截时保留中央播放按钮。 */
function playEpisode(episodeURL: string, options: PlayEpisodeOptions = {}) {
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
			if (
				error instanceof DOMException &&
				(error.name === 'NotAllowedError' || error.name === 'AbortError')
			) {
				return
			}
			console.error('播放失败', error)
			if (video.error) return

			const reason =
				error instanceof Error
					? `${error.name}: ${error.message}`
					: String(error)
			showNotice(
				'播放失败：无法开始播放',
				'error',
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

	video.source = {
		src: episodeURL,
		type: 'application/vnd.apple.mpegurl',
		preferPlayback: 'mse',
		engine: { hlsJs: SUBTITLE_OFF },
	}

	attempt()
	startNoVideoWatch(request)
}

/** 加载失败时把控制条露出来，让用户能打开选集换一集。 */
function revealPlayerControls(root: ShadowRoot) {
	const controls = root.querySelector<HTMLElement>('media-controls')
	if (!controls) return

	// v10 会因为播放器没 started 把控制条设成 inert，并在状态更新时反复加回。
	// 错误态下持续摘掉它，等新集元数据到了再停。
	controls.inert = false
	controlsGuard?.disconnect()
	controlsGuard = new MutationObserver(() => {
		if (controls.inert) controls.inert = false
	})
	controlsGuard.observe(controls, {
		attributes: true,
		attributeFilter: ['inert'],
	})

	const host = root.host
	if (host instanceof HTMLElement) {
		controlsHost = host
		host.style.setProperty('--media-controls-before-start', 'visible')
	}
}

/** 新集开始加载后交还控制条的显隐和 inert 管理给 v10。 */
function releasePlayerControls() {
	controlsGuard?.disconnect()
	controlsGuard = null
	controlsHost?.style.removeProperty('--media-controls-before-start')
	controlsHost = null
}

/** 皮肤内部是 open shadow root，注入样式去掉画中画、投屏和字幕入口。 */
function hideExtraControls(root: ShadowRoot) {
	injectShadowStyle(
		root,
		'data-hide-controls',
		[
			'media-pip-button, media-cast-button, media-captions-button { display: none !important; }',
			// 设置菜单里的字幕入口也去掉，避免留下一个空的字幕页。
			'media-menu-item:has(media-text[token="menu.captions"]) { display: none !important; }',
		].join('\n'),
	)
}

function loadWailsRuntime() {
	wailsRuntime ??= import('@wailsio/runtime')
	return wailsRuntime
}

/**
 * Wails 窗口里的全屏交给原生窗口：v10 的 HTML Fullscreen 在 WKWebView 里
 * 对容器元素不可用，点皮肤自带的按钮没反应。这里隐藏 v10 的原生按钮，
 * 换成一个同皮肤样式的按钮，调用 Wails 的 Window.ToggleFullscreen()。
 */
async function mountNativeFullscreenButton(root: ShadowRoot) {
	if (!hasWails) return

	const trailing = root.querySelector<HTMLElement>('.video-controls-trailing')
	if (!trailing) {
		console.warn('找不到播放器控制条，原生全屏按钮未挂载')
		return
	}

	injectShadowStyle(
		root,
		'data-wails-fullscreen',
		'media-fullscreen-button { display: none !important; }',
	)

	trailing.querySelector('.unfurl-wails-fullscreen-button')?.remove()

	const button = document.createElement('button')
	button.type = 'button'
	button.className =
		'media-button media-fullscreen-button video-controls-fullscreen-button unfurl-wails-fullscreen-button'
	button.setAttribute('aria-label', '全屏')
	button.title = '全屏'
	button.innerHTML = `
		<media-icon family="neutral" name="fullscreen-enter" class="media-button-icon media-fullscreen-button-enter-icon"></media-icon>
		<media-icon family="neutral" name="fullscreen-exit" class="media-button-icon media-fullscreen-button-exit-icon"></media-icon>
	`
	trailing.append(button)

	try {
		const { Events, Window } = await loadWailsRuntime()

		const sync = async () => {
			try {
				const fullscreen = await Window.IsFullscreen()
				button.toggleAttribute('data-fullscreen', fullscreen)
				button.setAttribute('aria-label', fullscreen ? '退出全屏' : '全屏')
				button.title = fullscreen ? '退出全屏' : '全屏'
			} catch (error) {
				console.error('读取窗口全屏状态失败', error)
			}
		}

		await sync()
		Events.On('common:WindowFullscreen', () => {
			void sync()
		})
		Events.On('common:WindowUnFullscreen', () => {
			void sync()
		})

		button.addEventListener('click', (event) => {
			event.stopPropagation()
			// 释放按钮焦点，否则 v10 控件会因 focus-within 一直保持可见。
			button.blur()
			void Window.ToggleFullscreen()
				.then(() => sync())
				.catch((error: unknown) => {
					console.error('切换播放器窗口全屏失败', error)
				})
		})
	} catch (error) {
		console.error('初始化原生全屏按钮失败', error)
	}
}

/** 视频尺寸可用后把窗口调整到视频大小，超出屏幕时按比例缩到 90%。 */
async function fitWindowToVideo() {
	// loadeddata / canplay / resize 会挨得很近，没有这个锁会重复 SetSize。
	if (!hasWails || fitting) return

	const width = video.videoWidth
	const height = video.videoHeight
	if (!width || !height) return
	if (width === lastFittedWidth && height === lastFittedHeight) return

	fitting = true
	try {
		const { Window } = await loadWailsRuntime()
		if (await Window.IsMaximised()) return
		// 全屏下改窗口尺寸会打断全屏，直接跳过。
		if (await Window.IsFullscreen()) return

		const maxWidth = Math.floor(window.screen.availWidth * 0.9)
		const maxHeight = Math.floor(window.screen.availHeight * 0.9)
		const scale = Math.min(1, maxWidth / width, maxHeight / height)
		const targetWidth = Math.max(480, Math.round(width * scale))
		const targetHeight = Math.max(270, Math.round(height * scale))

		await Window.SetSize(targetWidth, targetHeight)
		lastFittedWidth = width
		lastFittedHeight = height

		// 只在第一次适配时居中；用户拖过窗口后，换集不该再跳回屏幕中间。
		if (!windowCentered) {
			await Window.Center()
			windowCentered = true
		}
	} catch (error) {
		console.error('调整播放器窗口尺寸失败', error)
	} finally {
		fitting = false
	}
}

function setupEpisodes(
	root: ShadowRoot,
	episodes: Episode[],
	playlistURL: string,
) {
	const saved = readSavedEpisode(playlistURL)
	let currentIndex = saved
		? episodes.findIndex((episode) => episode.url === saved.url)
		: -1
	if (currentIndex < 0) currentIndex = 0

	const startTime =
		saved && saved.url === episodes[currentIndex]?.url ? saved.time : 0

	let menu: ReturnType<typeof mountEpisodeMenu> = null

	const playIndex = (index: number, at = 0) => {
		const episode = episodes[index]
		if (!episode) return

		currentItemName = episode.name
		updatePageTitle()

		// 先记下正在播的上一集和时间，再切到新的一集。
		savePosition(true)
		writeSavedEpisode(playlistURL, episode.url, at)
		menu?.setCurrent(index)
		playEpisode(episode.url, { startTime: at, playlistURL })
	}

	if (episodes.length > 1) {
		menu = mountEpisodeMenu(root, episodes, currentIndex, (index) => {
			// 解析新播放列表期间，旧选集菜单的点击直接丢弃。
			if (!sourceSwitching) playIndex(index)
		})
	}

	playIndex(currentIndex, startTime)
}

async function main() {
	await customElements.whenDefined('hlsjs-video')
	await customElements.whenDefined('video-neutral-skin')
	await customElements.whenDefined('video-player')
	// 等一帧，保证已有的自定义元素完成升级、皮肤 shadow root 已挂载。
	await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

	const root = mustQuery<HTMLElement>('video-neutral-skin').shadowRoot
	if (!root) throw new Error('播放器皮肤未挂载')

	hideExtraControls(root)
	// v10 自带的错误对话框是模态的，会和下面的详细提示叠在一起，直接移除。
	root.querySelector('media-error-dialog')?.remove()
	void mountNativeFullscreenButton(root)

	video.addEventListener('loadedmetadata', () => {
		mediaSwitchUntil = 0
		releasePlayerControls()
		hideNotice()
		app.removeAttribute('data-loading')
	})

	// 自动播放被拦或用户暂停后，无画面检测自己停了；真正播起来再恢复。
	video.addEventListener('play', () => {
		if (activeTarget && noVideoTimer === null) {
			startNoVideoWatch(playbackRequest)
		}
	})

	// hlsjs-video 的 videoWidth 在 loadedmetadata 时还可能为 0，
	// 等底层媒体真正拿到尺寸的 loadeddata / canplay / resize 再适配窗口。
	for (const eventName of ['loadeddata', 'canplay', 'resize'] as const) {
		video.addEventListener(eventName, () => {
			if (hasWails) void fitWindowToVideo()
		})
	}

	video.addEventListener('timeupdate', () => savePosition())
	video.addEventListener('pause', () => savePosition(true))
	video.addEventListener('seeked', () => savePosition(true))
	video.addEventListener('ended', () => savePosition(true))
	// 识别出直播后把已有的时间清零，只保留频道本身。
	video.addEventListener('streamtypechange', () => {
		if (video.streamType !== 'live') return
		if (activeTarget) {
			writeSavedEpisode(activeTarget.playlistURL, activeTarget.episodeURL, 0)
		}
	})
	window.addEventListener('pagehide', () => savePosition(true))
	window.addEventListener('beforeunload', () => savePosition(true))
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') savePosition(true)
	})

	let shownError: PlaybackError | null = null
	const handlePlaybackError = (error: PlaybackError | null) => {
		if (!error) {
			if (!shownError) return
			shownError = null
			// v10 清掉错误状态时，只在提示还处于错误态时收起；
			// 播放列表错误不归它管，不能被这里误关。
			if (notice.dataset.state === 'error') hideNotice()
			return
		}
		if (error === shownError) return

		shownError = error
		// 错误已经落地：换源窗口结束，后续事件可以正常写续播点。
		mediaSwitchUntil = 0
		console.error('播放器错误', error)
		app.removeAttribute('data-loading')
		revealPlayerControls(root)
		const { message, detail } = describePlaybackError(
			error,
			video.source?.src ?? '',
		)
		showNotice(message, 'error', detail, () => {
			const target = activeTarget
			if (target) {
				playEpisode(target.episodeURL, {
					force: true,
					startTime: video.currentTime,
					playlistURL: target.playlistURL,
				})
			} else {
				window.location.reload()
			}
		})
	}

	video.addEventListener('error', (event) => {
		handlePlaybackError(
			video.error ?? ((event as ErrorEvent).error as PlaybackError | null),
		)
	})

	// v10 自己的错误状态也接进来。它由 media error 事件同步，可能比元素
	// 监听更早或更晚触发，同一个错误对象按引用去重。
	const player = document.querySelector<VideoPlayerElement>('video-player')
	if (player?.store) {
		let lastStoreError: PlaybackError | null = null
		const syncStoreError = () => {
			const error = player.store?.state.error ?? null
			if (error === lastStoreError) return
			lastStoreError = error
			handlePlaybackError(error)
		}
		player.store.subscribe(syncStoreError)
		syncStoreError()
	} else {
		console.warn('找不到 v10 播放器 store，错误提示只接元素事件')
	}

	const rawURL = new URLSearchParams(location.search).get('url')?.trim() ?? ''
	currentSourceURL = rawURL

	const loadSource = async (nextURL: string, initial = false) => {
		const request = ++sourceRequest
		sourceSwitching = true
		try {
			const { playlistURL, episodes } = await resolveSource(nextURL)
			// 解析期间又换了源，丢掉过期结果。
			if (request !== sourceRequest) return

			if (!initial) savePosition(true)
			clearEpisodeMenu(root)
			currentSourceURL = nextURL
			applySourceTitle(nextURL, request)
			app.setAttribute('data-loading', '')
			showNotice('正在加载…')

			const pageURL = new URL(location.href)
			pageURL.searchParams.set('url', nextURL)
			history.replaceState(null, '', pageURL.toString())

			if (episodes) {
				setupEpisodes(root, episodes, playlistURL)
				return
			}

			const saved = readSavedEpisode(playlistURL)
			playEpisode(playlistURL, {
				playlistURL,
				startTime: saved?.url === playlistURL ? saved.time : 0,
			})
		} finally {
			if (request === sourceRequest) sourceSwitching = false
		}
	}

	mountSourceMenu(root, {
		getCurrentURL: () => currentSourceURL,
		onSelect: (nextURL) => loadSource(nextURL),
	})

	if (!rawURL) {
		showNotice('缺少播放地址', 'error', '页面地址没有 ?url= 参数')
		return
	}

	showNotice('正在加载…')

	try {
		await loadSource(rawURL, true)
	} catch (error) {
		console.error('加载播放列表失败', error)
		const message = error instanceof Error ? error.message : '播放列表加载失败'
		const cause =
			error instanceof Error && error.cause instanceof Error
				? error.cause.message
				: ''
		showNotice(
			message,
			'error',
			[cause ? `原因：${cause}` : '', `播放地址：${rawURL}`]
				.filter(Boolean)
				.join('\n'),
			() => window.location.reload(),
		)
	}
}

void main()
