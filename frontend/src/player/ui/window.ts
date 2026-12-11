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
 * - 普通浏览器退回 #app.requestFullscreen()，提示层在 #app 里也能显示。
 */
export async function mountFullscreenButton(root: ShadowRoot): Promise<void> {
	const trailing = root.querySelector<HTMLElement>('.video-controls-trailing')
	if (!trailing) {
		console.warn('找不到播放器控制条，全屏按钮未挂载')
		return
	}

	for (const element of root.querySelectorAll(
		'media-hotkey[action="toggleFullscreen"], media-gesture[action="toggleFullscreen"]',
	)) {
		element.remove()
	}
	injectShadowStyle(
		root,
		'data-fullscreen-button',
		'media-fullscreen-button { display: none !important; }',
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
		const sync = () => applyState(document.fullscreenElement !== null)
		sync()
		document.addEventListener('fullscreenchange', sync)

		toggle = async () => {
			if (document.fullscreenElement) await document.exitFullscreen()
			else await page.requestFullscreen()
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

	root
		.querySelector<HTMLElement>('media-container')
		?.addEventListener('dblclick', (event) => {
			const target = event.target as Element | null
			if (
				target?.closest(
					'button, input, textarea, select, media-controls, media-menu',
				)
			)
				return

			const stage = event.currentTarget as HTMLElement
			const rect = stage.getBoundingClientRect()
			const x = event.clientX - rect.left
			// 只认中间三分之一，左右两侧留给 v10 的双击快进/快退。
			if (x < rect.width / 3 || x > (rect.width * 2) / 3) return

			runToggle()
		})
}
