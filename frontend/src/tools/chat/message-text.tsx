import { cn } from 'cn'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useId, useState } from 'react'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import type { ChatMessage } from '@/lib/chat'
import { shouldFoldText } from './messages'
import { useMessageEnterClass } from './use-message-enter'

type TextMessageProps = {
	message: Extract<ChatMessage, { kind: 'text' }>
	own: boolean
	tail: boolean
}

export function TextMessage({ message, own, tail }: TextMessageProps) {
	const textId = useId()
	const [folded, setFolded] = useState(false)
	const foldable = shouldFoldText(message.text)
	const enterClass = useMessageEnterClass()

	return (
		<Bubble
			align={own ? 'end' : 'start'}
			variant={own ? 'ink' : 'paper'}
			className={cn(enterClass, 'max-w-[82%]')}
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
					'rounded-3xl px-4 py-2.5 pr-7 text-base leading-[1.78]',
					'rounded-tr-none',
					tail && (own ? 'rounded-br-sm' : 'rounded-bl-sm'),
				)}
			>
				<div
					id={textId}
					className={cn(
						'whitespace-pre-wrap',
						folded && 'line-clamp-2 overflow-hidden',
					)}
				>
					{message.text}
				</div>
				{foldable && (
					<Button
						type="button"
						variant="ghost"
						size="xs"
						data-slot="message-fold-toggle"
						aria-expanded={!folded}
						aria-controls={textId}
						className="mt-1.5 h-auto justify-start gap-1 px-0 py-0 text-xs text-inherit underline-offset-4 hover:bg-transparent hover:text-inherit hover:underline aria-expanded:bg-transparent aria-expanded:text-inherit"
						onClick={() => setFolded((value) => !value)}
					>
						{folded ? (
							<ChevronDown aria-hidden="true" />
						) : (
							<ChevronUp aria-hidden="true" />
						)}
						{folded ? '展开全文' : '折起来'}
					</Button>
				)}
			</BubbleContent>
		</Bubble>
	)
}
