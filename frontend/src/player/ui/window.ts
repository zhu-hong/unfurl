import { injectShadowStyle } from '../shared/shadow-style'

type WailsRuntime = typeof import('@wailsio/runtime')

let wailsRuntime: Promise<WailsRuntime> | undefined

/** 懒加载 Wails runtime，浏览器里不会执行到。 */
export function loadWailsRuntime(): Promise<WailsRuntime> {
	wailsRuntime ??= import('@wailsio/runtime')
	return wailsRuntime
}

interface FittableVideo {
	videoWidth: number
	videoHeight: number
}

let lastFittedWidth = 0
let lastFittedHeight = 0
let fitting = false
let windowCentered = false

/** 视频尺寸可用后把窗口调整到视频大小，超出屏幕时按比例缩到 90%。 */
export async function fitWindowToVideo(video: FittableVideo): Promise<void> {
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

interface OpenableMenu extends HTMLElement {
	open?: boolean
}

/** 菜单打开时不要抢 f 键，字母键留给菜单自己的 typeahead。 */
function hasOpenMenu(root: ShadowRoot): boolean {
	for (const menu of root.querySelectorAll<OpenableMenu>('media-menu')) {
		if (menu.open) return true
	}
	return false
}

/**
 * 全屏统一走这里。v10 的 HTML Fullscreen 只渲染容器，页面级的 #notice
 * 会被一起藏掉，所以移除它的按钮、f 热键和双击手势：
 * - Wails 窗口用原生 Window.ToggleFullscreen()；
 * - 普通浏览器全屏 #app，提示层也在全屏范围内；
 * - 中间区域的单击/双击自己判定（v10 的双击窗口只有 200ms，慢一点
 *   就会退化成两次单击），左右两侧仍然交给皮肤的单击/双击手势。
 */
export async function mountFullscreenButton(root: ShadowRoot): Promise<void> {
	const trailing = root.querySelector<HTMLElement>('.video-controls-trailing')
	if (!trailing) {
		console.warn('找不到播放器控制条，全屏按钮未挂载')
		return
	}
	const stage = root.querySelector<HTMLElement>('media-container')

	for (const element of root.querySelectorAll(
		'media-hotkey[action="toggleFullscreen"], media-gesture[action="toggleFullscreen"]',
	)) {
		element.remove()
	}
	injectShadowStyle(
		root,
		'data-fullscreen-button',
		[
			'media-fullscreen-button { display: none !important; }',
			// 关掉双击缩放，否则触屏双击会被浏览器先吃掉。
			'media-container { touch-action: manipulation; }',
		].join('\n'),
	)

	trailing.querySelector('.unfurl-fullscreen-button')?.remove()

	const button = document.createElement('button')
	button.type = 'button'
	button.className =
		'media-button media-fullscreen-button video-controls-fullscreen-button unfurl-fullscreen-button'
	button.setAttribute('aria-label', '全屏')
	button.title = '全屏'
	button.innerHTML = `
		<media-icon family="neutral" name="fullscreen-enter" class="media-button-icon media-fullscreen-button-enter-icon"></media-icon>
		<media-icon family="neutral" name="fullscreen-exit" class="media-button-icon media-fullscreen-button-exit-icon"></media-icon>
	`
	trailing.append(button)

	const applyState = (fullscreen: boolean) => {
		button.toggleAttribute('data-fullscreen', fullscreen)
		button.setAttribute('aria-label', fullscreen ? '退出全屏' : '全屏')
		button.title = fullscreen ? '退出全屏' : '全屏'
	}

	let toggle: () => Promise<void>

	if (hasWails) {
		try {
			const { Events, Window } = await loadWailsRuntime()

			const sync = async () => {
				try {
					applyState(await Window.IsFullscreen())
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

			toggle = async () => {
				await Window.ToggleFullscreen()
				await sync()
			}
		} catch (error) {
			console.error('初始化原生全屏按钮失败', error)
			return
		}
	} else {
		const page = document.getElementById('app') ?? document.body
		const innerVideo = document
			.querySelector('hlsjs-video')
			?.shadowRoot?.querySelector('video') as
			| (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
			| null

		const sync = () => applyState(document.fullscreenElement !== null)
		sync()
		document.addEventListener('fullscreenchange', sync)
		// iPhone 只能进视频自己的全屏，跟踪它的进出状态。
		innerVideo?.addEventListener('webkitbeginfullscreen', () =>
			applyState(true),
		)
		innerVideo?.addEventListener('webkitendfullscreen', () => applyState(false))

		toggle = async () => {
			if (document.fullscreenElement) {
				await document.exitFullscreen()
				return
			}
			if (
				document.fullscreenEnabled &&
				typeof page.requestFullscreen === 'function'
			) {
				await page.requestFullscreen()
				return
			}
			if (innerVideo?.webkitEnterFullscreen) {
				innerVideo.webkitEnterFullscreen()
				return
			}
			throw new Error('当前浏览器不支持全屏')
		}
	}

	const runToggle = () => {
		void toggle().catch((error: unknown) => {
			console.error('切换全屏失败', error)
		})
	}

	button.addEventListener('click', (event) => {
		event.stopPropagation()
		// 释放按钮焦点，否则 v10 控件会因 focus-within 一直保持可见。
		button.blur()
		runToggle()
	})

	// 皮肤原来的 f 热键和中间双击已经移除，这里用同一个开关补回来。
	document.addEventListener('keydown', (event) => {
		if (event.defaultPrevented) return
		if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
		if (event.key !== 'f' && event.key !== 'F') return

		const target = event.composedPath()[0]
		if (
			target instanceof HTMLElement &&
			target.closest('input, textarea, select, [contenteditable="true"]')
		)
			return
		if (hasOpenMenu(root)) return

		event.preventDefault()
		runToggle()
	})

	if (!stage) return

	const player = document.querySelector<TappablePlayer>('video-player')
	const store = player?.store ?? null

	// 中间区域的单击沿用皮肤原来的语义：鼠标切换播放/暂停，触屏切换控制条。
	const singleTap = (pointerType: string) => {
		if (pointerType === 'touch') {
			store?.state.toggleControls?.()
			return
		}
		if (pointerType !== 'mouse') return

		const state = store?.state
		if (state?.play && state.pause) {
			if (state.paused && !state.autoplaying) void state.play()
			else state.pause()
			return
		}

		const media = document.querySelector<TappableMedia>('hlsjs-video')
		if (!media) return
		if (media.paused) {
			void media
				.play()
				.catch((error: unknown) => console.error('播放失败', error))
		} else media.pause()
	}

	let down: { at: number; x: number; y: number } | null = null
	let lastTap: {
		at: number
		x: number
		y: number
		pointerType: string
	} | null = null
	let tapTimer: number | null = null

	const clearTapTimer = () => {
		if (tapTimer === null) return
		window.clearTimeout(tapTimer)
		tapTimer = null
	}

	const host = root.host as HTMLElement

	host.addEventListener(
		'pointerdown',
		(event: PointerEvent) => {
			if (!event.isPrimary) return
			if (event.pointerType === 'mouse' && event.button !== 0) return
			down = { at: event.timeStamp, x: event.clientX, y: event.clientY }
		},
		{ capture: true },
	)

	host.addEventListener(
		'pointercancel',
		() => {
			down = null
			lastTap = null
			clearTapTimer()
		},
		{ capture: true },
	)

	host.addEventListener(
		'pointerup',
		(event: PointerEvent) => {
			const start = down
			down = null
			if (!start || !event.isPrimary) return
			if (event.pointerType === 'mouse' && event.button !== 0) return
			if (event.timeStamp - start.at > 500) return
			if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
				return
			}

			const target = event.composedPath()[0]
			if (
				target instanceof Element &&
				target.closest(
					'button, input, textarea, select, media-controls, media-menu',
				)
			)
				return
			if (hasOpenMenu(root)) return

			const rect = stage.getBoundingClientRect()
			if (!rect.width) return
			const x = event.clientX - rect.left
			// 只认中间三分之一，左右两侧留给 v10 的双击快进/快退。
			if (x < rect.width / 3 || x > (rect.width * 2) / 3) return

			// 中间区域由这里独占，避免 v10 的点击/双击手势再处理一遍。
			event.stopPropagation()

			const now = event.timeStamp
			if (
				lastTap &&
				now - lastTap.at <= 400 &&
				Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 32
			) {
				clearTapTimer()
				lastTap = null
				event.preventDefault()
				runToggle()
				return
			}

			clearTapTimer()
			lastTap = {
				at: now,
				x: event.clientX,
				y: event.clientY,
				pointerType: event.pointerType,
			}
			tapTimer = window.setTimeout(() => {
				tapTimer = null
				const tap = lastTap
				lastTap = null
				if (!tap) return
				singleTap(tap.pointerType)
			}, 400)
		},
		{ capture: true },
	)
}

interface TappableStoreState {
	paused?: boolean
	autoplaying?: boolean
	play?: () => Promise<void> | void
	pause?: () => void
	toggleControls?: () => void
}

interface TappablePlayer extends HTMLElement {
	store?: { state: TappableStoreState } | null
}

interface TappableMedia extends HTMLElement {
	paused: boolean
	play: () => Promise<void>
	pause: () => void
}
