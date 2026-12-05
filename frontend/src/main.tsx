import {
	createHashHistory,
	createRouter,
	RouterProvider,
} from '@tanstack/react-router'
import '@wailsio/runtime'
import { StrictMode } from 'react'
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

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<RouterProvider router={router} />
	</StrictMode>,
)
