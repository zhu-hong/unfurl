/**
 * 往播放器皮肤的 shadow root 注入一段样式。同一个标记只注入一次，
 * 页面初始化或选集切换时重复调用不会叠加 style 节点。
 */
export function injectShadowStyle(
	root: ShadowRoot,
	flag: string,
	css: string,
): void {
	if (root.querySelector(`style[${flag}]`)) return

	const style = document.createElement('style')
	style.setAttribute(flag, '')
	style.textContent = css
	root.append(style)
}
