import { Settings } from 'lucide-react'
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@/components/ui/tooltip'
import { UserAvatar } from '@/components/user'
import { useUserStore } from '@/lib/user'

type UserDockProps = {
	onOpenSettings: (sectionId?: string) => void
}

// 侧栏底部的身份区：头像和昵称打开「资料」，齿轮打开「设置」，两者共处一行。
export function UserDock({ onOpenSettings }: UserDockProps) {
	const id = useUserStore((s) => s.id)
	const name = useUserStore((s) => s.name)

	return (
		<div className="border-t border-sidebar-border px-1 pt-2">
			<div className="flex items-center gap-1">
				<button
					type="button"
					title={name}
					onClick={() => onOpenSettings('profile')}
					className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-sidebar-foreground outline-none ring-sidebar-ring transition-colors hover:bg-sidebar-accent focus-visible:ring-2"
				>
					<UserAvatar
						id={id}
						name={name}
						size={24}
						className="rounded-md"
						decorative
					/>
					<span className="min-w-0 truncate text-sm">{name}</span>
				</button>
				<Tooltip>
					<TooltipTrigger
						render={
							<button
								type="button"
								aria-label="设置"
								onClick={() => onOpenSettings()}
								className="flex size-8 shrink-0 items-center justify-center rounded-md text-sidebar-foreground/70 outline-none ring-sidebar-ring transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2"
							/>
						}
					>
						<Settings className="size-4" />
					</TooltipTrigger>
					<TooltipContent side="top">设置</TooltipContent>
				</Tooltip>
			</div>
		</div>
	)
}
