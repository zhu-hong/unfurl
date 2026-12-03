import { Outlet } from '@tanstack/react-router'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useEffect, useState } from 'react'
import { AppHeader } from '@/components/app-header'
import { AppSidebar } from '@/components/app-sidebar'
import { CommandMenu } from '@/components/command-menu'
import { SettingsDialog } from '@/components/settings-dialog'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'

const MIN_SIDEBAR_WIDTH = 220
const MAX_SIDEBAR_WIDTH = 380
const DEFAULT_SIDEBAR_WIDTH = 256
const SIDEBAR_WIDTH_KEY = 'unfurl-sidebar-width'

function readSidebarWidth(): number {
	try {
		const stored = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
		if (
			Number.isFinite(stored) &&
			stored >= MIN_SIDEBAR_WIDTH &&
			stored <= MAX_SIDEBAR_WIDTH
		) {
			return stored
		}
	} catch {
		// Storage may be unavailable; fall back to the default width.
	}
	return DEFAULT_SIDEBAR_WIDTH
}

export function AppShell() {
	const [commandOpen, setCommandOpen] = useState(false)
	const [settingsOpen, setSettingsOpen] = useState(false)
	const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth)
	const [resizing, setResizing] = useState(false)

	useEffect(() => {
		try {
			localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth))
		} catch {
			// Persisting is best-effort.
		}
	}, [sidebarWidth])

	useEffect(() => {
		document.documentElement.dataset.sidebarResizing = resizing
			? 'true'
			: 'false'
	}, [resizing])

	const startResize = (event: ReactPointerEvent) => {
		event.preventDefault()
		const startX = event.clientX
		const startWidth = sidebarWidth
		setResizing(true)

		const onMove = (moveEvent: PointerEvent) => {
			const next = Math.min(
				MAX_SIDEBAR_WIDTH,
				Math.max(MIN_SIDEBAR_WIDTH, startWidth + moveEvent.clientX - startX),
			)
			setSidebarWidth(next)
		}
		const onUp = () => {
			setResizing(false)
			window.removeEventListener('pointermove', onMove)
			window.removeEventListener('pointerup', onUp)
		}

		window.addEventListener('pointermove', onMove)
		window.addEventListener('pointerup', onUp)
	}

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
				event.preventDefault()
				setCommandOpen((open) => !open)
			}
		}
		window.addEventListener('keydown', onKeyDown)
		return () => window.removeEventListener('keydown', onKeyDown)
	}, [])

	return (
		<SidebarProvider
			style={
				{
					'--sidebar-width': `${sidebarWidth}px`,
				} as React.CSSProperties
			}
		>
			<AppSidebar
				onOpenSettings={() => setSettingsOpen(true)}
				onResizeStart={startResize}
			/>
			<SidebarInset className="h-svh overflow-hidden">
				<AppHeader onOpenCommand={() => setCommandOpen(true)} />
				<div className="min-h-0 flex-1 overflow-auto">
					<Outlet />
				</div>
			</SidebarInset>
			<CommandMenu open={commandOpen} onOpenChange={setCommandOpen} />
			<SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
		</SidebarProvider>
	)
}
