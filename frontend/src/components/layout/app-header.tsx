import { useRouterState } from '@tanstack/react-router'
import { cn } from 'cn'
import { Search } from 'lucide-react'
import { ToolTitle } from '@/components/layout/tool-title'
import { WindowControls } from '@/components/layout/window-controls'
import { Button } from '@/components/ui/button'
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar'
import { useIsMobile } from '@/hooks/use-mobile'
import { isWailsMac, isWailsWindows } from '@/lib/platform'
import { getTool } from '@/tools/registry'

type AppHeaderProps = {
	onOpenCommand: () => void
}

export function AppHeader({ onOpenCommand }: AppHeaderProps) {
	const { state } = useSidebar()
	const isMobile = useIsMobile()
	const pathname = useRouterState({ select: (s) => s.location.pathname })
	const tool = pathname.startsWith('/tools/')
		? getTool(pathname.slice('/tools/'.length))
		: undefined

	return (
		<header
			className={cn(
				'flex shrink-0 items-center justify-between gap-2 border-b border-border [--wails-draggable:drag]',
				isWailsMac ? 'h-[56px]' : 'h-[40px]',
				// Windows 的窗口按钮要贴住右边缘，所以这一侧不留内边距。
				isWailsWindows ? 'pl-3 pr-0' : 'px-3',
			)}
		>
			<div
				className={cn(
					// 让出交通灯这块 padding 和侧栏滑动同速过渡，否则状态一换就跳 80px
					'flex min-w-0 items-center gap-2 transition-[padding-left] duration-200 ease-linear [--wails-draggable:no-drag]',
					// Clear the macOS traffic lights once the sidebar is collapsed.
					// Windows 没有交通灯，窗口再窄也不需要这段留白。
					isWailsMac && (state === 'collapsed' || isMobile) && 'pl-[80px]',
				)}
			>
				<SidebarTrigger />
				{tool && <ToolTitle className="text-sm font-medium" text={tool.name} />}
			</div>
			<div className="flex-auto"></div>
			<div className="flex items-center gap-1.5 [--wails-draggable:no-drag]">
				<Button
					variant="outline"
					size="sm"
					className="gap-2 text-muted-foreground"
					onClick={onOpenCommand}
				>
					<Search className="size-4" />
					<span className="hidden sm:inline">搜索工具</span>
					<kbd className="pointer-events-none hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[0.7em] sm:inline">
						⌘K
					</kbd>
				</Button>
			</div>
			<WindowControls />
		</header>
	)
}
