import { injectShadowStyle } from '../shared/shadow-style'

let controlsGuard: MutationObserver | null = null
let controlsHost: HTMLElement | null = null

/** 加载或出错时把控制条露出来，让用户能继续切播放源或换一集。 */
export function revealPlayerControls(root: ShadowRoot): void {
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
		// 加载/错误态下中间的播放按钮没有意义，还会和提示转圈叠在一起。
		host.setAttribute('data-loading', '')
	}
}

/** 新集开始加载后交还控制条的显隐和 inert 管理给 v10。 */
export function releasePlayerControls(): void {
	controlsGuard?.disconnect()
	controlsGuard = null
	controlsHost?.style.removeProperty('--media-controls-before-start')
	controlsHost?.removeAttribute('data-loading')
	controlsHost = null
}

/** 移动端给控制条留出底部安全区，避免按钮压到 home indicator。 */
export function padControlsForSafeArea(root: ShadowRoot): void {
	injectShadowStyle(
		root,
		'data-safe-area',
		'.video-controls-content { padding-bottom: calc(var(--media-spacing, 4px) + env(safe-area-inset-bottom, 0px)); }',
	)
}

/** 皮肤内部是 open shadow root，注入样式去掉画中画、投屏和字幕入口。 */
export function hideExtraControls(root: ShadowRoot): void {
	injectShadowStyle(
		root,
		'data-hide-controls',
		[
			'media-pip-button, media-cast-button, media-captions-button { display: none !important; }',
			// 控制条不显示音量入口，音量仍可用快捷键调整。
			'media-mute-button, media-volume-slider, .media-volume-popover { display: none !important; }',
			// 设置菜单里的字幕入口也去掉，避免留下一个空的字幕页。
			'media-menu-item:has(media-text[token="menu.captions"]) { display: none !important; }',
			// 加载/错误态由 revealPlayerControls 打上标记，收起中间的播放按钮。
			':host([data-loading]) .video-controls-center { display: none !important; }',
		].join('\n'),
	)
}
