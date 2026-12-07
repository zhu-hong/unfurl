import { isWailsMac } from './platform'

// 只有 Wails 窗口才能打开本机播放器；浏览器和局域网访问一律走复制/下载。
export function canUseIINA(): boolean {
	return isWailsMac
}

// 动态 import binding，浏览器里不加载 Wails runtime。
export async function openInIINA(url: string): Promise<void> {
	if (!hasWails) {
		throw new Error('IINA 只在 Unfurl 窗口里可用')
	}
	const { OpenInIINA } = await import(
		'../../bindings/local/unfurl/internal/service/playerservice'
	)
	await OpenInIINA(url)
}
