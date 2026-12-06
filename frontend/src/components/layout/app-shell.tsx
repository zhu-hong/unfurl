import { Outlet, useRouterState } from '@tanstack/react-router'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useEffect, useState } from 'react'
import { CommandMenu } from '@/components/command/command-menu'
import { AppHeader } from '@/components/layout/app-header'
import { AppSidebar } from '@/components/layout/app-sidebar'
import { SettingsDialog } from '@/components/settings/settings-dialog'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/toast'

const MIN_SIDEBAR_WIDTH = 220
const MAX_SIDEBAR_WIDTH = 380
const DEFAULT_SIDEBAR_WIDTH = 256
const SIDEBAR_WIDTH_KEY = 'unfurl-sidebar-width'
const SIDEBAR_OPEN_KEY = 'unfurl-sidebar-open'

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
	} catch (cause) {
		// 存储不可用时就回退到默认宽度，但错误要留痕。
		console.warn('读取侧边栏宽度失败，回退到默认宽度', cause)
	}
	return DEFAULT_SIDEBAR_WIDTH
}

function readSidebarOpen(): boolean {
	try {
		return localStorage.getItem(SIDEBAR_OPEN_KEY) !== 'false'
	} catch (cause) {
		console.warn('读取侧边栏展开状态失败，默认展开', cause)
		return true
	}
}

export function AppShell() {
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	})
	const [commandOpen, setCommandOpen] = useState(false)
	const [settingsOpen, setSettingsOpen] = useState(false)
	const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth)
	const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen)
	const [resizing, setResizing] = useState(false)

	useEffect(() => {
		try {
			localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth))
		} catch (cause) {
			console.warn('保存侧边栏宽度失败', cause)
		}
	}, [sidebarWidth])

	useEffect(() => {
		document.documentElement.dataset.sidebarResizing = resizing
			? 'true'
			: 'false'
	}, [resizing])

	useEffect(() => {
		try {
			localStorage.setItem(SIDEBAR_OPEN_KEY, String(sidebarOpen))
		} catch (cause) {
			console.warn('保存侧边栏展开状态失败', cause)
		}
	}, [sidebarOpen])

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
		<Toaster>
			<SidebarProvider
				open={sidebarOpen}
				onOpenChange={setSidebarOpen}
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
						{/* 切页时按路径重挂一次，做短淡入 + 4px 上移；减少动效时关掉 */}
						<div
							key={pathname}
							className="h-full animate-in overflow-hidden duration-300 ease-out fade-in-0 motion-reduce:animate-none slide-in-from-bottom-1"
						>
							<Outlet />
						</div>
					</div>
				</SidebarInset>
				<CommandMenu open={commandOpen} onOpenChange={setCommandOpen} />
				<SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
			</SidebarProvider>
		</Toaster>
	)
}
