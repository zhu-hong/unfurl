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
import { mountSourceMenu } from './menus/source-menu'
import { mustQuery } from './shared/dom'
import {
	hideExtraControls,
	releasePlayerControls,
	revealPlayerControls,
} from './ui/controls'
import { hideNotice, isNoticeError, showNotice } from './ui/notice'
import { composeTitle, describeSourceURL } from './ui/title'
import {
	fitWindowToVideo,
	loadWailsRuntime,
	mountNativeFullscreenButton,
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

const app = mustQuery<HTMLElement>('#app')

let sourceRequest = 0
let currentSourceURL = ''
// 标题由「来源名 · 当前集名」拼出来，两边都可能暂时为空。
let sourceLabel = ''
let currentItemName = ''
let pageTitle = ''
// 解析新播放列表期间，旧选集菜单的点击直接忽略。
let sourceSwitching = false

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
		clearMediaSwitchWindow()
		releasePlayerControls()
		hideNotice()
		app.removeAttribute('data-loading')
	})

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
			if (isNoticeError()) hideNotice()
			return
		}
		if (error === shownError) return

		shownError = error
		// 错误已经落地：换源窗口结束，后续事件可以正常写续播点。
		clearMediaSwitchWindow()
		console.error('播放器错误', error)
		app.removeAttribute('data-loading')
		revealPlayerControls(root)
		const { message, detail } = describePlaybackError(
			error,
			video.source?.src ?? '',
		)
		showNotice(message, 'error', detail, () => {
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
