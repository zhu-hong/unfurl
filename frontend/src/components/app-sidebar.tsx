import { Link, useRouterState } from '@tanstack/react-router'
import clsx from 'clsx'
import { Settings } from 'lucide-react'
import type { PointerEvent as ReactPointerEvent } from 'react'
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
} from '@/components/ui/sidebar'
import { toolGroups, tools } from '@/tools/registry'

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

	return (
		<Sidebar collapsible="offcanvas">
			<SidebarHeader className={isMac ? 'pt-[48px]' : 'pt-4'}>
				<div
					className={clsx(
						'flex items-center gap-2 [--wails-draggable:drag]',
						isMac ? 'pl-[12px]' : 'pl-2',
					)}
				>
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
										return (
											<SidebarMenuItem key={tool.id}>
												<SidebarMenuButton
													isActive={pathname === `/tools/${tool.id}`}
													tooltip={tool.name}
													render={
														<Link
															to="/tools/$toolId"
															params={{ toolId: tool.id }}
														/>
													}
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
