import './shared/zh-cn'
import '@videojs/html/video/player'
import '@videojs/html/video/neutral-skin'
import '@videojs/html/media/hlsjs-video'
import { describePlaybackError, type PlaybackError } from './core/errors'
import {
	clearMediaSwitchWindow,
	getPlaybackTarget,
	playEpisode,
	resumeNoVideoWatch,
	savePosition,
	video,
} from './core/playback'
import { type Episode, resolveSource } from './core/playlist'
import { readSavedEpisode, writeSavedEpisode } from './core/resume'
import { loadSubscriptions } from './data/subscriptions'
import { clearEpisodeMenu, mountEpisodeMenu } from './menus/episode-menu'
import { mountSourceMenu, type SourceMenuHandle } from './menus/source-menu'
import { mustQuery } from './shared/dom'
import {
	hideExtraControls,
	padControlsForSafeArea,
	releasePlayerControls,
	revealPlayerControls,
} from './ui/controls'
import {
	hideNotice,
	isNoticeError,
	isPlaylistError,
	showError,
	showLoading,
} from './ui/notice'
import { composeTitle, describeSourceURL } from './ui/title'
import {
	fitWindowToVideo,
	loadWailsRuntime,
	mountFullscreenButton,
} from './ui/window'
import './ui/title-bar'
import './player.css'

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

let sourceRequest = 0
let sourceAbort: AbortController | null = null
let currentSourceURL = ''
// 标题由「来源名 · 当前集名」拼出来，两边都可能暂时为空。
let sourceLabel = ''
let currentItemName = ''
let pageTitle = ''
// 解析新播放列表期间，旧选集菜单的点击直接忽略。
let sourceSwitching = false

// 播放中卡顿超过这么久才出加载提示，避免每小段缓冲都闪一下。
const LOADING_DELAY_MS = 500
let loadingTimer: number | null = null

function clearLoadingTimer(): void {
	if (loadingTimer === null) return
	window.clearTimeout(loadingTimer)
	loadingTimer = null
}

/** 收起加载提示；错误提示不归这里管。 */
function finishLoading(): void {
	clearLoadingTimer()
	if (!isNoticeError()) hideNotice()
}

function showLoadingSoon(): void {
	if (loadingTimer !== null) return
	loadingTimer = window.setTimeout(() => {
		loadingTimer = null
		if (isNoticeError()) return
		// 暂停着但数据已经够播，说明不是加载慢，提示该交给按钮而不是继续转。
		if (video.paused && video.readyState >= 3) return
		showLoading()
	}, LOADING_DELAY_MS)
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

function setupEpisodes(
	root: ShadowRoot,
	episodes: Episode[],
	playlistURL: string,
	sourceMenu: SourceMenuHandle,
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

	// 有分集时播放列表收进设置菜单，控制栏留选集入口；没有分集就留在控制栏。
	sourceMenu.setMode(episodes.length > 1 ? 'settings' : 'controls')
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
	padControlsForSafeArea(root)
	// v10 自带的错误对话框是模态的，会和下面的详细提示叠在一起，直接移除。
	root.querySelector('media-error-dialog')?.remove()
	// 皮肤自带的缓冲指示器会和页面自己的加载提示同时出现，只留页面这一套；
	// controls 里那个只负责隐藏中央播放按钮的 wrapper 保留。
	root.querySelector('.media-buffering-indicator')?.remove()
	void mountFullscreenButton(root)

	// 加载期间让控制条保持可用，流卡住时还能切播放源或选集。
	revealPlayerControls(root)
	video.addEventListener('loadstart', () => {
		revealPlayerControls(root)
		// 换集/换源不一定经过 showLoading，新资源开始加载就起延迟定时器兜底。
		showLoadingSoon()
	})

	// v10 的快捷键挂在 media-container 上，窗口第一次拿到键盘焦点时容器还没焦点，
	// 先替用户把焦点放上去，按键才会进热键处理。
	const stage = root.querySelector<HTMLElement>('media-container')
	stage?.focus({ preventScroll: true })

	video.addEventListener('loadedmetadata', clearMediaSwitchWindow)

	// 加载提示统一由页面接管：真正播起来才收，播放中卡顿延迟一会儿再出。
	video.addEventListener('waiting', () => {
		if (video.paused) return
		showLoadingSoon()
	})
	video.addEventListener('playing', () => {
		// 真正播起来了，加载提示和播放器错误都该收；播放列表错误留着。
		clearLoadingTimer()
		if (!isPlaylistError()) hideNotice()
		releasePlayerControls()
	})
	video.addEventListener('pause', finishLoading)
	video.addEventListener('ended', finishLoading)

	// 暂停时跳到没缓冲的位置不触发 waiting，按同样的延迟补一次提示，
	// seek 完成或数据够了就收。
	let pausedSeek = false
	video.addEventListener('seeking', () => {
		if (!video.paused) return
		pausedSeek = true
		showLoadingSoon()
	})
	video.addEventListener('seeked', () => {
		if (!pausedSeek) return
		pausedSeek = false
		finishLoading()
	})

	// 自动播放被策略拦住又不报错时，媒体能播却一直停着，别让提示一直转。
	const dropLoadingIfPaused = () => {
		if (isNoticeError() || !video.paused || video.error) return
		finishLoading()
		releasePlayerControls()
	}
	video.addEventListener('canplay', dropLoadingIfPaused)
	video.addEventListener('canplaythrough', dropLoadingIfPaused)

	// 自动播放被拦或用户暂停后，无画面检测自己停了；真正播起来再恢复。
	video.addEventListener('play', resumeNoVideoWatch)

	// hlsjs-video 的 videoWidth 在 loadedmetadata 时还可能为 0，
	// 等底层媒体真正拿到尺寸的 loadeddata / canplay / resize 再适配窗口。
	for (const eventName of ['loadeddata', 'canplay', 'resize'] as const) {
		video.addEventListener(eventName, () => {
			if (hasWails) void fitWindowToVideo(video)
		})
	}

	video.addEventListener('timeupdate', () => savePosition())
	video.addEventListener('pause', () => savePosition(true))
	video.addEventListener('seeked', () => savePosition(true))
	video.addEventListener('ended', () => savePosition(true))
	// 识别出直播后把已有的时间清零，只保留频道本身。
	video.addEventListener('streamtypechange', () => {
		if (video.streamType !== 'live') return
		const target = getPlaybackTarget()
		if (target) writeSavedEpisode(target.playlistURL, target.episodeURL, 0)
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
			if (isNoticeError() && !isPlaylistError()) hideNotice()
			return
		}
		if (error === shownError) return

		shownError = error
		// 错误已经落地：换源窗口结束，后续事件可以正常写续播点。
		clearMediaSwitchWindow()
		console.error('播放器错误', error)
		revealPlayerControls(root)
		const { message, detail } = describePlaybackError(
			error,
			video.source?.src ?? '',
		)
		showError(message, detail, () => {
			const target = getPlaybackTarget()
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
		// 新的切换取消上一份还没回来的播放列表请求。
		sourceAbort?.abort()
		const abort = new AbortController()
		sourceAbort = abort
		try {
			let resolved: Awaited<ReturnType<typeof resolveSource>>
			try {
				resolved = await resolveSource(nextURL, abort.signal)
			} catch (error) {
				// 被新的切换取消的旧请求不提示，等新的那次结果。
				if (request !== sourceRequest) return
				throw error
			}
			// 解析期间又换了源，丢掉过期结果。
			if (request !== sourceRequest) return
			const { playlistURL, episodes } = resolved

			if (!initial) savePosition(true)
			clearEpisodeMenu(root)
			currentSourceURL = nextURL
			applySourceTitle(nextURL, request)
			showLoading()

			const pageURL = new URL(location.href)
			pageURL.searchParams.set('url', nextURL)
			history.replaceState(null, '', pageURL.toString())

			if (episodes) {
				setupEpisodes(root, episodes, playlistURL, sourceMenu)
				return
			}

			sourceMenu.setMode('controls')
			const saved = readSavedEpisode(playlistURL)
			playEpisode(playlistURL, {
				playlistURL,
				startTime: saved?.url === playlistURL ? saved.time : 0,
			})
		} finally {
			if (request === sourceRequest) {
				sourceSwitching = false
				sourceAbort = null
			}
		}
	}

	const sourceMenu = mountSourceMenu(root, {
		getCurrentURL: () => currentSourceURL,
		getCurrentLabel: () => sourceLabel,
		onSelect: (nextURL) => loadSource(nextURL),
	})

	if (!rawURL) {
		showError('缺少播放地址', '页面地址没有 ?url= 参数')
		return
	}

	showLoading()

	try {
		await loadSource(rawURL, true)
	} catch (error) {
		console.error('加载播放列表失败', error)
		const message = error instanceof Error ? error.message : '播放列表加载失败'
		const cause =
			error instanceof Error && error.cause instanceof Error
				? error.cause.message
				: ''
		showError(
			message,
			[cause ? `原因：${cause}` : '', `播放地址：${rawURL}`]
				.filter(Boolean)
				.join('\n'),
			() => window.location.reload(),
			'playlist',
		)
	}
}

void main().catch((error: unknown) => {
	console.error('播放器初始化失败', error)
	const message = error instanceof Error ? error.message : '未知错误'
	showError('播放器初始化失败', message)
})
