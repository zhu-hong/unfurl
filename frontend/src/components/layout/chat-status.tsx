import { cn } from 'cn'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
	Popover,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
} from '@/components/ui/popover'
import { getOrCreateClientID, getOrCreateName } from '@/lib/chat'
import { restartChat } from '@/lib/chat-session'
import { useChatStore } from '@/lib/chat-store'

const STATE_LABEL = {
	connecting: '连接中',
	open: '已连接',
	reconnecting: '重连中',
	closed: '已断开',
} as const

// ChatStatus 是右下角的连接指示灯：正常绿点、断开红点、连接中灰点，
// 不写字；状态、成员和重试都收在点开的面板里。
export function ChatStatus() {
	const state = useChatStore((s) => s.state)
	const members = useChatStore((s) => s.members)
	const error = useChatStore((s) => s.error)
	const [identity] = useState(() => ({
		id: getOrCreateClientID(),
		name: getOrCreateName(),
	}))

	const dot =
		state === 'open'
			? 'bg-status-online'
			: state === 'closed'
				? 'bg-destructive'
				: state === 'reconnecting'
					? 'bg-status-warning'
					: 'bg-muted-foreground'

	return (
		<div className="fixed right-3 bottom-3 z-40">
			<Popover>
				<PopoverTrigger
					render={
						<Button variant="ghost" size="icon-sm" className="rounded-full" />
					}
					aria-label={`聊天连接：${STATE_LABEL[state]}`}
				>
					<span className={cn('size-2 rounded-full', dot)} aria-hidden="true" />
				</PopoverTrigger>
				<PopoverContent side="top" align="end" className="w-64 gap-3">
					<PopoverHeader>
						<PopoverTitle>{STATE_LABEL[state]}</PopoverTitle>
						{error ? (
							<PopoverDescription className="text-destructive">
								{error.message}
							</PopoverDescription>
						) : (
							<PopoverDescription>{identity.name}</PopoverDescription>
						)}
					</PopoverHeader>
					{members.length > 0 && (
						<div className="flex flex-col gap-1.5">
							<span className="text-xs text-muted-foreground">
								成员 {members.length}
							</span>
							<ul className="flex max-h-48 flex-col gap-1 overflow-auto">
								{members.map((member) => (
									<li
										key={member.id}
										className="flex items-center gap-2 text-sm"
									>
										<span
											className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
											aria-hidden="true"
										/>
										<span className="truncate">{member.name}</span>
										{member.id === identity.id && (
											<span className="text-xs text-muted-foreground">你</span>
										)}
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
