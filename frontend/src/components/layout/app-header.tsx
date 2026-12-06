import { useRouterState } from '@tanstack/react-router'
import { cn } from 'cn'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar'
import { useIsMobile } from '@/hooks/use-mobile'
import { getTool } from '@/tools/registry'

const isMac =
	typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')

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
		<header className="flex h-[56px] shrink-0 items-center justify-between gap-2 border-b border-border px-3 [--wails-draggable:drag]">
			<div
				className={cn(
					// 让出交通灯这块 padding 和侧栏滑动同速过渡，否则状态一换就跳 80px
					'flex min-w-0 items-center gap-2 transition-[padding-left] duration-200 ease-linear [--wails-draggable:no-drag]',
					// Clear the macOS traffic lights once the sidebar is collapsed.
					hasWails &&
						((isMac && state === 'collapsed') || isMobile) &&
						'pl-[80px]',
				)}
			>
				<SidebarTrigger />
				{tool && (
					// 换工具时标题跟着换一次，用短淡入 + 轻微上移替代硬切
					<span
						key={tool.id}
						className="animate-in truncate text-sm font-medium duration-200 ease-out fade-in-0 motion-reduce:animate-none slide-in-from-bottom-1"
					>
						{tool.name}
					</span>
				)}
			</div>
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
		</header>
	)
}
