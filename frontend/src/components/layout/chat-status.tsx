import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import {
	Popover,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
} from '@/components/ui/popover'
import { UserAvatar } from '@/components/user'
import { restartChat } from '@/lib/chat-session'
import { useChatStore } from '@/lib/chat-store'
import { useUserStore } from '@/lib/user'

const STATE_LABEL = {
	connecting: '连接中',
	open: '已连接',
	reconnecting: '重连中',
	closed: '已断开',
} as const

// ChatStatus 是右下角的连接指示灯：正常绿点、断开红点、连接中灰点，
// 重连中圆点和外圈带脉冲；不写字，状态、成员和重试都收在点开的面板里。
export function ChatStatus() {
	const state = useChatStore((s) => s.state)
	const members = useChatStore((s) => s.members)
	const error = useChatStore((s) => s.error)
	const identityId = useUserStore((s) => s.id)
	// 自己由右下角这个入口代表，面板里只列其他成员。
	const others = members.filter((member) => member.id !== identityId)

	const dot =
		state === 'open'
			? 'bg-status-online'
			: state === 'closed'
				? 'bg-destructive'
				: state === 'reconnecting'
					? 'bg-status-warning'
					: 'bg-muted-foreground'

	return (
		<div className="fixed right-1.5 bottom-1.5 z-40">
			<Popover>
				<PopoverTrigger
					render={
						<Button variant="ghost" size="icon-sm" className="rounded-full" />
					}
					aria-label={`聊天连接：${STATE_LABEL[state]}`}
				>
					<span className="relative flex size-2" aria-hidden="true">
						{state === 'reconnecting' && (
							<span className="absolute inset-0 animate-ping rounded-full bg-status-warning opacity-75 motion-reduce:animate-none" />
						)}
						<span
							className={cn(
								'relative size-2 rounded-full',
								dot,
								state === 'reconnecting' &&
									'animate-pulse motion-reduce:animate-none',
							)}
						/>
					</span>
				</PopoverTrigger>
				<PopoverContent side="top" align="end" className="w-64 gap-3">
					<PopoverHeader>
						<PopoverTitle>{STATE_LABEL[state]}</PopoverTitle>
						{error && (
							<PopoverDescription className="text-destructive">
								{error.message}
							</PopoverDescription>
						)}
					</PopoverHeader>
					{others.length > 0 && (
						<div className="flex flex-col gap-1.5">
							<div className="flex items-baseline gap-1.5 text-xs">
								<span className="text-muted-foreground">其余成员</span>
								<span className="font-medium text-foreground tabular-nums">
									{others.length}
								</span>
							</div>
							<ul className="flex max-h-48 flex-col gap-1 overflow-auto">
								{others.map((member) => (
									<li
										key={member.id}
										className="flex items-center gap-2 text-sm"
									>
										<UserAvatar
											id={member.id}
											name={member.name}
											size={20}
											className="rounded-sm"
											decorative
										/>
										<span className="truncate">{member.name}</span>
									</li>
								))}
							</ul>
						</div>
					)}
					{state === 'closed' && (
						<Button
							variant="outline"
							size="sm"
							className="w-full"
							onClick={restartChat}
						>
							重新连接
						</Button>
					)}
				</PopoverContent>
			</Popover>
		</div>
	)
}
