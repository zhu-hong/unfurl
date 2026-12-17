import { useCallback, useEffect, useRef, useState } from 'react'
import { isWails } from '@/lib/platform'

type WailsRuntime = typeof import('@wailsio/runtime')

let wailsRuntime: Promise<WailsRuntime> | undefined

function loadWailsRuntime(): Promise<WailsRuntime> {
	wailsRuntime ??= import('@wailsio/runtime')
	return wailsRuntime
}

async function exitWindowFullscreen(): Promise<void> {
	try {
		const { Window } = await loadWailsRuntime()
		await Window.UnFullscreen()
	} catch (cause) {
		console.error('退出窗口全屏失败', cause)
	}
}

export function useTouchpadFullscreen(): {
	fullscreen: boolean
	toggleFullscreen: () => void
} {
	const [fullscreen, setFullscreen] = useState(false)
	const fullscreenRef = useRef(false)
	const enteredNativeRef = useRef(false)
	const enteredBrowserRef = useRef(false)

	const setMode = useCallback((next: boolean) => {
		fullscreenRef.current = next
		setFullscreen(next)
	}, [])

	useEffect(() => {
		if (isWails) {
			let disposed = false
			let unsubscribe: (() => void) | undefined
			// Wails WebView 没有 HTML Fullscreen API；原生全屏被系统退出时，
			// 监听事件把页内覆盖层一起收掉。
			void loadWailsRuntime()
				.then(({ Events }) => {
					if (disposed) {
						return
					}
					unsubscribe = Events.On('common:WindowUnFullscreen', () => {
						enteredNativeRef.current = false
						if (fullscreenRef.current) {
							setMode(false)
						}
					})
				})
				.catch((cause) => {
					console.error('订阅窗口全屏状态失败', cause)
				})

			return () => {
				disposed = true
				unsubscribe?.()
				if (enteredNativeRef.current) {
					enteredNativeRef.current = false
					fullscreenRef.current = false
					void exitWindowFullscreen()
				}
			}
		}

		// 请求整个文档全屏，键盘/设置 Sheet 的 portal 也在全屏范围内。
		const onFullscreenChange = () => {
			if (document.fullscreenElement === null) {
				enteredBrowserRef.current = false
				if (fullscreenRef.current) {
					setMode(false)
				}
			}
		}
		document.addEventListener('fullscreenchange', onFullscreenChange)
		return () => {
			document.removeEventListener('fullscreenchange', onFullscreenChange)
			if (enteredBrowserRef.current) {
				enteredBrowserRef.current = false
				fullscreenRef.current = false
				if (document.fullscreenElement !== null) {
					void document.exitFullscreen().catch((cause) => {
						console.error('退出浏览器全屏失败', cause)
					})
				}
			}
		}
	}, [setMode])

	const enterBrowserFullscreen = async () => {
		if (
			document.fullscreenElement !== null ||
			!document.fullscreenEnabled ||
			typeof document.documentElement.requestFullscreen !== 'function'
		) {
			return
		}
		enteredBrowserRef.current = true
		try {
			await document.documentElement.requestFullscreen()
		} catch (cause) {
			enteredBrowserRef.current = false
			console.warn('浏览器全屏不可用，使用页内全屏', cause)
		}
	}

	const enterWindowFullscreen = async () => {
		try {
			const { Window } = await loadWailsRuntime()
			if (!fullscreenRef.current) {
				return
			}
			if (await Window.IsFullscreen()) {
				return
			}
			if (!fullscreenRef.current) {
				return
			}
			enteredNativeRef.current = true
			await Window.Fullscreen()
		} catch (cause) {
			enteredNativeRef.current = false
			console.error('进入窗口全屏失败', cause)
		}
	}

	const toggleFullscreen = () => {
		if (fullscreenRef.current) {
			setMode(false)
			if (isWails) {
				if (enteredNativeRef.current) {
					enteredNativeRef.current = false
					void exitWindowFullscreen()
				}
				return
			}
			if (enteredBrowserRef.current) {
				enteredBrowserRef.current = false
				if (document.fullscreenElement !== null) {
					void document.exitFullscreen().catch((cause) => {
						console.error('退出浏览器全屏失败', cause)
					})
				}
			}
			return
		}
		setMode(true)
		if (isWails) {
			void enterWindowFullscreen()
			return
		}
		void enterBrowserFullscreen()
	}

	return { fullscreen, toggleFullscreen }
}
