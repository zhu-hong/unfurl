import {
	createHashHistory,
	createRouter,
	RouterProvider,
} from '@tanstack/react-router'
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { startChatDownloadEvents } from './lib/chat-download'
import { startChat } from './lib/chat-session'
import { routeTree } from './routeTree.gen'
import './index.css'

// 浏览器访问时没有 Wails 桥接，加载运行时只会打一条“仅 UI 预览”的警告。
// 页面本身就由本机 HTTP 服务提供，接口和下载链接都走同一来源，浏览器里可以正常用。
if (hasWails) {
	void import('@wailsio/runtime')
}

// Hash history keeps the location in the fragment, so the HTTP service can
// serve the app from "/" without a catch-all route that would swallow API 404s.
const router = createRouter({ routeTree, history: createHashHistory() })

declare module '@tanstack/react-router' {
	interface Register {
		router: typeof router
	}
}

// 首屏挂载后通知开屏动画退出，逻辑见 index.html 里 #splash 的脚本。
function SplashGate() {
	useEffect(() => {
		window.__unfurlReady = true
		window.dispatchEvent(new Event('unfurl:ready'))
	}, [])

	return null
}

// 长连接在应用启动时就建立，和当前路由无关；断线由模块自己重连。
startChat()
// 下载进度事件只挂在 Wails 运行时里，浏览器里是空操作。
startChatDownloadEvents()

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<RouterProvider router={router} />
		<SplashGate />
	</StrictMode>,
)
