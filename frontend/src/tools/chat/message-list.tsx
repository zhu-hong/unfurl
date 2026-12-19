import { useMemo, useRef } from 'react'
import { BubbleGroup } from '@/components/ui/bubble'
import {
	Message,
	MessageAvatar,
	MessageContent,
	MessageFooter,
	MessageGroup,
} from '@/components/ui/message'
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@/components/ui/tooltip'
import { UserAvatar } from '@/components/user'
import { FileBubble } from './file-bubble'
import { TextMessage } from './message-text'
import type { MessageGroupItem } from './messages'
import { formatDivider, stableGroupKeys } from './messages'

type MessageListProps = {
	items: MessageGroupItem[]
	selfId: string
}

export function MessageList({ items, selfId }: MessageListProps) {
	const keyLookupRef = useRef<Map<string, string>>(new Map())
	const groupKeys = useMemo(() => {
		const next = stableGroupKeys(items, keyLookupRef.current)
		keyLookupRef.current = next.lookup
		return next.keys
	}, [items])

	return (
		<div className="flex flex-col gap-5">
			{items.map((item, index) => {
				const own = item.from.id === selfId
				const lastTs = item.messages[item.messages.length - 1].ts

				return (
					<MessageGroup key={groupKeys[index]}>
						<Message align={own ? 'end' : 'start'}>
							{!own && (
								<Tooltip>
									<TooltipTrigger
										render={
											<MessageAvatar
												aria-label={item.from.name}
												tabIndex={0}
												className="rounded-md bg-transparent"
											>
												<UserAvatar
													id={item.from.id}
													name={item.from.name}
													size={24}
													className="rounded-md"
													decorative
												/>
											</MessageAvatar>
										}
									/>
									<TooltipContent side="top">{item.from.name}</TooltipContent>
								</Tooltip>
							)}
							<MessageContent>
								<BubbleGroup className="w-full">
									{item.messages.map((message, index) => {
										const tail = index === item.messages.length - 1

										return message.kind === 'file' ? (
											<FileBubble
												key={message.id}
												file={message.file}
												own={own}
												tail={tail}
											/>
										) : (
											<TextMessage
												key={message.id}
												message={message}
												own={own}
												tail={tail}
											/>
										)
									})}
								</BubbleGroup>
								<MessageFooter className="gap-1.5 px-1 text-xs font-normal tabular-nums">
									{!own && (
										<>
											<span className="font-sans font-medium">
												{item.from.name}
											</span>
											<span aria-hidden="true">·</span>
										</>
									)}
									<time dateTime={new Date(lastTs).toISOString()}>
										{formatDivider(lastTs)}
									</time>
								</MessageFooter>
							</MessageContent>
						</Message>
					</MessageGroup>
				)
			})}
		</div>
	)
}
