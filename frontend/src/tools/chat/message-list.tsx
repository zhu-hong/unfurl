import { Bubble, BubbleContent, BubbleGroup } from '@/components/ui/bubble'
import { Marker, MarkerContent } from '@/components/ui/marker'
import {
	Message,
	MessageAvatar,
	MessageContent,
	MessageGroup,
} from '@/components/ui/message'
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@/components/ui/tooltip'
import { UserAvatar } from '@/components/user'
import { FileBubble } from './file-bubble'
import type { ChatTimelineItem } from './messages'
import { formatDivider } from './messages'

type MessageListProps = {
	items: ChatTimelineItem[]
	selfId: string
}

export function MessageList({ items, selfId }: MessageListProps) {
	return (
		<div className="flex flex-col gap-4">
			{items.map((item) => {
				if (item.kind === 'notice') {
					return (
						<Marker
							key={item.key}
							className="justify-center text-center text-xs"
						>
							{item.text}
						</Marker>
					)
				}

				const own = item.from.id === selfId

				return (
					<MessageGroup key={item.key}>
						{item.showTime && (
							<Marker variant="separator">
								<MarkerContent>
									<time dateTime={new Date(item.startedAt).toISOString()}>
										{formatDivider(item.startedAt)}
									</time>
								</MarkerContent>
							</Marker>
						)}
						<Message align={own ? 'end' : 'start'}>
							{!own && (
								<Tooltip>
									<TooltipTrigger
										render={
											<MessageAvatar
												aria-label={item.from.name}
												tabIndex={0}
												className="-translate-y-1.5 rounded-md bg-transparent"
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
									{item.messages.map((message) =>
										message.kind === 'file' ? (
											<FileBubble
												key={message.id}
												file={message.file}
												own={own}
											/>
										) : (
											<Bubble
												key={message.id}
												align={own ? 'end' : 'start'}
												variant={own ? 'default' : 'muted'}
											>
												<BubbleContent className="whitespace-pre-wrap px-2 py-1">
													{message.text}
												</BubbleContent>
											</Bubble>
										),
									)}
								</BubbleGroup>
							</MessageContent>
						</Message>
					</MessageGroup>
				)
			})}
		</div>
	)
}
