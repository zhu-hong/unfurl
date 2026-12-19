import { cn } from 'cn'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import type { ChatMessage } from '@/lib/chat'

type TextMessageProps = {
	message: Extract<ChatMessage, { kind: 'text' }>
	own: boolean
	tail: boolean
}

export function TextMessage({ message, own, tail }: TextMessageProps) {
	return (
		<Bubble
			align={own ? 'end' : 'start'}
			variant={own ? 'ink' : 'paper'}
			className="motion-safe:animate-[chat-message-in_460ms_cubic-bezier(0.22,0.82,0.26,1)_both] max-w-[82%]"
		>
			<span
				aria-hidden="true"
				data-slot="bubble-fold"
				className="pointer-events-none absolute top-0 right-0 z-10 size-7"
			>
				<span className="absolute inset-0 bg-background [clip-path:polygon(0_0,100%_0,100%_100%)]" />
				<span
					className={cn(
						'absolute inset-0 [clip-path:polygon(0_0,100%_100%,0_100%)]',
						own ? 'chat-fold-ink' : 'chat-fold-paper',
					)}
				/>
			</span>
			<BubbleContent
				className={cn(
					'whitespace-pre-wrap rounded-3xl px-4 py-2.5 pr-7 text-base leading-[1.78]',
					'rounded-tr-none',
					tail && (own ? 'rounded-br-sm' : 'rounded-bl-sm'),
				)}
			>
				{message.text}
			</BubbleContent>
		</Bubble>
	)
}
