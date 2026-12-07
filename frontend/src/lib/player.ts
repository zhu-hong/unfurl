import { isWailsMac } from './platform'

type PlayerService =
	typeof import('../../bindings/local/unfurl/internal/service/playerservice')

// 动态 import binding，浏览器里不加载 Wails runtime。
function loadPlayerService(): Promise<PlayerService> {
	return import('../../bindings/local/unfurl/internal/service/playerservice')
}

export async function openInIINA(url: string): Promise<void> {
	if (!hasWails) {
		throw new Error('IINA 只在 Unfurl 窗口里可用')
	}
	const { OpenInIINA } = await loadPlayerService()
	await OpenInIINA(url)
}

async function openPlayerWindow(url: string): Promise<void> {
	if (!hasWails) {
		throw new Error('带窗口的播放器只在 Unfurl 窗口里可用')
	}
	const { OpenPlayerWindow } = await loadPlayerService()
	await OpenPlayerWindow(url)
}

// 浏览器模式：新窗口播放，尺寸只作初始值，浏览器可以忽略。
function openInBrowser(url: string): void {
	const playerURL = new URL('/player.html', location.href)
	playerURL.searchParams.set('url', url)
	const opened = window.open(playerURL.toString(), '_blank')
	if (!opened) {
		throw new Error('浏览器拦截了播放窗口，请允许弹窗后重试')
	}
	opened.opener = null
}

/**
 * 统一播放入口：
 * - Wails macOS 先交给 IINA，启动失败才开内置播放器；
 * - Wails Windows 直接用内置播放器；
 * - 浏览器直接开新窗口。
 */
export async function play(url: string): Promise<void> {
	if (isWailsMac) {
		try {
			await openInIINA(url)
			return
		} catch (cause) {
			// IINA 不可用是预期分支，不打扰用户，直接落到内置播放器。
			console.warn('打开 IINA 失败，改用内置播放器', cause)
		}
	}

	if (hasWails) {
		await openPlayerWindow(url)
		return
	}

	openInBrowser(url)
}
