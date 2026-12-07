import './zh-cn'
import '@videojs/html/video/player'
import '@videojs/html/video/neutral-skin'
import '@videojs/html/media/hlsjs-video'
import episodeMenuStyles from './episode-menu.css?inline'
import './title-bar'
import './player.css'

/** 播放列表里的一条可播放记录。 */
interface Episode {
	name: string
	url: string
}

/**
 * 只声明页面用到的 hlsjs-video 成员。source 显式给 type，因为应用的
 * 去广告地址没有 .m3u8 后缀，引擎无法靠 URL 判断这是 HLS。
 */
interface HlsVideo extends HTMLElement {
	source: {
		src: string
		type: 'application/vnd.apple.mpegurl'
		preferPlayback: 'mse'
	} | null
	videoWidth: number
	videoHeight: number
	error: MediaError | null
	play(): Promise<void>
}

interface EpisodeMenu {
	setCurrent(index: number): void
}

const LAST_EPISODE_PREFIX = 'unfurl.player.last:'
const EPISODE_MENU_ID = 'unfurl-episode-menu'
const EPISODE_TRIGGER_ID = 'unfurl-episode-trigger'

let playbackRequest = 0
let metadataPlayHandler: (() => void) | null = null
let lastFittedWidth = 0
let lastFittedHeight = 0

function mustQuery<T extends Element>(selector: string): T {
	const element = document.querySelector<T>(selector)
	if (!element) throw new Error(`播放器页面缺少 ${selector}`)
	return element
}

const video = mustQuery<HlsVideo>('hlsjs-video')
const app = mustQuery<HTMLElement>('#app')
const notice = mustQuery<HTMLElement>('#notice')
const noticeText = mustQuery<HTMLElement>('#notice .notice-text')

let wailsRuntime: Promise<typeof import('@wailsio/runtime')> | undefined

function showNotice(message: string, state: 'loading' | 'error' = 'loading') {
	noticeText.textContent = message
	notice.dataset.state = state
	notice.hidden = false
}

function hideNotice() {
	notice.hidden = true
}

/** 解析订阅导出的扩展 m3u，忽略不认识的标签。 */
function parseEpisodes(text: string, base: URL): Episode[] {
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

function readLastEpisode(playlistURL: string): string | null {
	try {
		return localStorage.getItem(LAST_EPISODE_PREFIX + playlistURL)
	} catch (error) {
		console.warn('读取上次播放的选集失败', error)
		return null
	}
}

function writeLastEpisode(playlistURL: string, episodeURL: string) {
	try {
		localStorage.setItem(LAST_EPISODE_PREFIX + playlistURL, episodeURL)
	} catch (error) {
		console.warn('保存上次播放的选集失败', error)
	}
}

/** 切换 source 并尝试播放；自动播放被浏览器拦截时保留中央播放按钮。 */
function playEpisode(episodeURL: string) {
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
		})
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
	}

	attempt()
}

/** 皮肤内部是 open shadow root，注入样式去掉画中画和投屏按钮。 */
function hideExtraControls(root: ShadowRoot) {
	if (root.querySelector('style[data-hide-controls]')) return

	const style = document.createElement('style')
	style.dataset.hideControls = ''
	style.textContent =
		'media-pip-button, media-cast-button { display: none !important; }'
	root.append(style)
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

	if (!root.querySelector('style[data-wails-fullscreen]')) {
		const style = document.createElement('style')
		style.dataset.wailsFullscreen = ''
		style.textContent = 'media-fullscreen-button { display: none !important; }'
		root.append(style)
	}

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
	if (!hasWails) return

	const width = video.videoWidth
	const height = video.videoHeight
	if (!width || !height) return
	if (width === lastFittedWidth && height === lastFittedHeight) return

	try {
		const { Window } = await loadWailsRuntime()
		if (await Window.IsMaximised()) return

		const maxWidth = Math.floor(window.screen.availWidth * 0.9)
		const maxHeight = Math.floor(window.screen.availHeight * 0.9)
		const scale = Math.min(1, maxWidth / width, maxHeight / height)
		const targetWidth = Math.max(480, Math.round(width * scale))
		const targetHeight = Math.max(270, Math.round(height * scale))

		await Window.SetSize(targetWidth, targetHeight)
		await Window.Center()
		lastFittedWidth = width
		lastFittedHeight = height
	} catch (error) {
		console.error('调整播放器窗口尺寸失败', error)
	}
}

/**
 * 在 Neutral 的控制条右侧挂一个 v10 media-menu。按钮显示本集名称，
 * 菜单和设置弹层使用同一套组件与皮肤样式。
 */
function mountEpisodeMenu(
	root: ShadowRoot,
	episodes: Episode[],
	initialIndex: number,
	onSelect: (index: number) => void,
): EpisodeMenu | null {
	const controlsEnd = root.querySelector<HTMLElement>('.video-controls-end')
	if (!controlsEnd) {
		console.warn('找不到播放器控制条，选集菜单未挂载')
		return null
	}

	root.querySelector(`#${EPISODE_TRIGGER_ID}`)?.remove()
	root.querySelector(`#${EPISODE_MENU_ID}`)?.remove()

	if (!root.querySelector('style[data-episode-menu]')) {
		const style = document.createElement('style')
		style.dataset.episodeMenu = ''
		style.textContent = episodeMenuStyles
		root.append(style)
	}

	const trigger = document.createElement('button')
	trigger.type = 'button'
	trigger.id = EPISODE_TRIGGER_ID
	trigger.className = 'unfurl-episode-trigger'
	trigger.setAttribute('commandfor', EPISODE_MENU_ID)
	trigger.setAttribute('aria-haspopup', 'menu')

	const triggerLabel = document.createElement('span')
	triggerLabel.className = 'unfurl-episode-label'
	trigger.append(triggerLabel)

	const menu = document.createElement('media-menu')
	menu.id = EPISODE_MENU_ID
	menu.className =
		'media-popup media-popup-surface media-menu-popup media-menu-resizable-popup unfurl-episode-menu'
	menu.setAttribute('side', 'top')
	menu.setAttribute('align', 'end')

	const content = document.createElement('media-menu-content')
	content.className = 'media-menu-content'

	const items = episodes.map((episode, index) => {
		const item = document.createElement('media-menu-item')
		item.className =
			'media-menu-item media-menu-trigger-item unfurl-episode-item'
		item.title = episode.name

		const name = document.createElement('span')
		name.className = 'unfurl-episode-name'
		name.textContent = episode.name

		const check = document.createElement('media-icon')
		check.setAttribute('family', 'neutral')
		check.setAttribute('name', 'check')
		check.className = 'media-menu-radio-item-icon unfurl-episode-check'

		item.append(name, check)
		item.addEventListener('click', () => onSelect(index))
		content.append(item)
		return item
	})

	menu.append(content)
	// 放到进度条右侧、设置按钮左侧。
	controlsEnd.prepend(menu)
	controlsEnd.prepend(trigger)

	const setCurrent = (index: number) => {
		const episode = episodes[index]
		if (!episode) return
		triggerLabel.textContent = episode.name
		trigger.title = episode.name
		for (const [itemIndex, item] of items.entries()) {
			if (itemIndex === index) item.setAttribute('aria-current', 'true')
			else item.removeAttribute('aria-current')
		}
	}

	setCurrent(initialIndex)
	return { setCurrent }
}

function setupEpisodes(
	root: ShadowRoot,
	episodes: Episode[],
	playlistURL: string,
) {
	let currentIndex = episodes.findIndex(
		(episode) => episode.url === readLastEpisode(playlistURL),
	)
	if (currentIndex < 0) currentIndex = 0

	let menu: EpisodeMenu | null = null

	const choose = (index: number) => {
		const episode = episodes[index]
		if (!episode) return
		writeLastEpisode(playlistURL, episode.url)
		menu?.setCurrent(index)
		playEpisode(episode.url)
	}

	if (episodes.length > 1) {
		menu = mountEpisodeMenu(root, episodes, currentIndex, choose)
	}

	choose(currentIndex)
}

async function resolveSource(rawURL: string): Promise<{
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

	let response: Response
	try {
		response = await fetch(url)
	} catch (error) {
		throw new Error('播放列表请求失败，请检查网络或地址', { cause: error })
	}

	if (!response.ok) {
		throw new Error(`播放列表请求失败（HTTP ${response.status}）`)
	}

	const text = await response.text()

	// 有些服务把 HLS 清单挂在 .m3u 路径下，按清单直接播放。
	if (/#EXT-X-/.test(text)) {
		return { playlistURL: url.toString() }
	}

	const episodes = parseEpisodes(text, url)
	if (episodes.length === 0) {
		throw new Error('播放列表里没有可播放的条目')
	}
	return { playlistURL: url.toString(), episodes }
}

async function main() {
	await customElements.whenDefined('hlsjs-video')
	await customElements.whenDefined('video-neutral-skin')
	// 等一帧，保证已有的自定义元素完成升级、皮肤 shadow root 已挂载。
	await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

	const root = mustQuery<HTMLElement>('video-neutral-skin').shadowRoot
	if (!root) throw new Error('播放器皮肤未挂载')

	hideExtraControls(root)
	void mountNativeFullscreenButton(root)

	video.addEventListener('loadedmetadata', () => {
		hideNotice()
		app.removeAttribute('data-loading')
	})

	// hlsjs-video 的 videoWidth 在 loadedmetadata 时还可能为 0，
	// 等底层媒体真正拿到尺寸的 loadeddata / canplay / resize 再适配窗口。
	for (const eventName of ['loadeddata', 'canplay', 'resize'] as const) {
		video.addEventListener(eventName, () => {
			if (hasWails) void fitWindowToVideo()
		})
	}

	video.addEventListener('error', () => {
		console.error('播放器加载失败', video.error)
		showNotice('播放失败', 'error')
	})

	const rawURL = new URLSearchParams(location.search).get('url')?.trim() ?? ''
	if (!rawURL) {
		showNotice('缺少播放地址', 'error')
		return
	}

	showNotice('正在加载…')

	try {
		const { playlistURL, episodes } = await resolveSource(rawURL)

		if (episodes) {
			setupEpisodes(root, episodes, playlistURL)
		} else {
			playEpisode(playlistURL)
		}
	} catch (error) {
		console.error('加载播放列表失败', error)
		showNotice(
			error instanceof Error ? error.message : '播放列表加载失败',
			'error',
		)
	}
}

void main()
