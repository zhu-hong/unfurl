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

/**
 * Wails 窗口里的全屏交给原生窗口：v10 的 HTML Fullscreen 在 WKWebView 里
 * 对容器元素不可用，点皮肤自带的按钮没反应。这里隐藏 v10 的原生按钮，
 * 换成一个同皮肤样式的按钮，调用 Wails 的 Window.ToggleFullscreen()。
 */
export async function mountNativeFullscreenButton(
	root: ShadowRoot,
): Promise<void> {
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
