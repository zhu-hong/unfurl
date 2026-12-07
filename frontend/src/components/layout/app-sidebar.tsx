import { Link, useRouterState } from '@tanstack/react-router'
import { cn } from 'cn'
import { Settings } from 'lucide-react'
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import appIcon from '@/assets/app-icon-small.svg'
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	useSidebar,
} from '@/components/ui/sidebar'
import { toast } from '@/components/ui/toast'
import { toolGroups, tools } from '@/tools/registry'

async function openExternal(url: string) {
	try {
		const { Browser } = await import('@wailsio/runtime')
		await Browser.OpenURL(url)
	} catch (cause) {
		console.error('打开外链失败', cause)
		toast.add({ type: 'error', title: '打开 IPTV 失败' })
	}
}

const isMac =
	typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')

type AppSidebarProps = {
	onOpenSettings: () => void
	onResizeStart: (event: ReactPointerEvent) => void
}

export function AppSidebar({ onOpenSettings, onResizeStart }: AppSidebarProps) {
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	})
	const { isMobile, setOpenMobile } = useSidebar()

	const showHeader = !(hasWails && !isMac)

	return (
		<Sidebar collapsible="offcanvas">
			{showHeader && (
				<SidebarHeader className={cn(hasWails && isMac && 'pt-[50px]')}>
					<div className="flex items-center gap-2 [--wails-draggable:drag]">
						<img
							src={appIcon}
							alt=""
							width={32}
							height={32}
							className="size-8 shrink-0"
							draggable={false}
						/>
						<span className="text-sm font-semibold">Unfurl</span>
					</div>
				</SidebarHeader>
			)}

			<SidebarContent>
				{toolGroups.map((group) => (
					<SidebarGroup key={group}>
						<SidebarGroupLabel>{group}</SidebarGroupLabel>
						<SidebarGroupContent>
							<SidebarMenu>
								{tools
									.filter((tool) => tool.group === group)
									.map((tool) => {
										const Icon = tool.icon
										const onToolClick = (e: MouseEvent) => {
											if (isMobile) {
												setOpenMobile(false)
											}
											if (tool.type === 'external' && hasWails) {
												e.preventDefault()
												void openExternal(tool.url)
											}
										}
										const renderTarget =
											tool.type === 'internal' ? (
												<Link
													to="/tools/$toolId"
													params={{ toolId: tool.id }}
													onClick={onToolClick}
												/>
											) : (
												<a
													href={tool.url}
													target="_blank"
													rel="noopener noreferrer"
													onClick={onToolClick}
												/>
											)

										return (
											<SidebarMenuItem key={tool.id}>
												<SidebarMenuButton
													isActive={
														tool.type === 'internal' &&
														pathname === `/tools/${tool.id}`
													}
													tooltip={tool.name}
													render={renderTarget}
												>
													<Icon />
													<span>{tool.name}</span>
												</SidebarMenuButton>
											</SidebarMenuItem>
										)
									})}
							</SidebarMenu>
						</SidebarGroupContent>
					</SidebarGroup>
				))}
			</SidebarContent>

			<SidebarFooter className="gap-1">
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton tooltip="设置" onClick={onOpenSettings}>
							<Settings />
							<span>设置</span>
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarFooter>

			<div
				role="separator"
				aria-orientation="vertical"
				aria-label="调整侧栏宽度"
				className="absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize touch-none select-none"
				onPointerDown={onResizeStart}
			/>
		</Sidebar>
	)
}
