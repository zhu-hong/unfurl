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
import type { MessageGroup as MessageGroupData } from './messages'
import { formatDivider } from './messages'

type MessageListProps = {
	groups: MessageGroupData[]
	selfId: string
}

export function MessageList({ groups, selfId }: MessageListProps) {
	return (
		<div className="flex flex-col gap-4 px-8 py-4">
			{groups.map((group) => {
				const own = group.from.id === selfId

				return (
					<MessageGroup key={group.key}>
						{group.showTime && (
							<Marker variant="separator">
								<MarkerContent>
									<time dateTime={new Date(group.startedAt).toISOString()}>
										{formatDivider(group.startedAt)}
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
												aria-label={group.from.name}
												tabIndex={0}
												className="-translate-y-1.5 rounded-md bg-transparent"
											>
												<UserAvatar
													id={group.from.id}
													name={group.from.name}
													size={24}
													className="rounded-md"
													decorative
												/>
											</MessageAvatar>
										}
									/>
									<TooltipContent side="top">{group.from.name}</TooltipContent>
								</Tooltip>
							)}
							<MessageContent>
								<BubbleGroup className="w-full">
									{group.messages.map((message) => (
										<Bubble
											key={message.id}
											align={own ? 'end' : 'start'}
											variant={own ? 'default' : 'muted'}
										>
											<BubbleContent className="whitespace-pre-wrap px-2 py-1">
												{message.text}
											</BubbleContent>
										</Bubble>
									))}
								</BubbleGroup>
							</MessageContent>
						</Message>
					</MessageGroup>
				)
			})}
		</div>
	)
}
