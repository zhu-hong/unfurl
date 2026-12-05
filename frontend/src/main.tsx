import {
	createHashHistory,
	createRouter,
	RouterProvider,
} from '@tanstack/react-router'
import '@wailsio/runtime'
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { routeTree } from './routeTree.gen'
import './index.css'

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

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<RouterProvider router={router} />
		<SplashGate />
	</StrictMode>,
)
