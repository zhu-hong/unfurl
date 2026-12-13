import { cn } from 'cn'
import { Loader2, SendHorizontal } from 'lucide-react'
import { type KeyboardEvent, type RefObject, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { CHAT_TEXT_LIMIT, type ChatError, type ChatState } from '@/lib/chat'
import { restartChat, sendChatMessage } from '@/lib/chat-session'
import { countChars } from './messages'

// 离上限还有一段距离时不打扰，接近了才显示计数。
const COUNT_VISIBLE_AT = 1800
// WebKit 会在确认候选词的 Enter keydown 之前先派发 compositionend，
// isComposing 已经归 false；这个窗口内把 Enter 当成组字的一部分。
const IME_ENTER_GUARD_MS = 50

type ComposerProps = {
	state: ChatState
	error?: ChatError
	onSent: () => void
	textareaRef?: RefObject<HTMLTextAreaElement | null>
}

export function Composer({ state, error, onSent, textareaRef }: ComposerProps) {
	const [draft, setDraft] = useState('')
	const composing = useRef(false)
	const compositionEndedAt = useRef(0)
	// 触屏没有 Shift，Enter 留给换行，发送交给按钮。
	const [enterSends] = useState(
		() => !window.matchMedia('(pointer: coarse)').matches,
	)

	const count = countChars(draft)
	const canSend =
		state === 'open' && draft.trim() !== '' && count <= CHAT_TEXT_LIMIT

	const send = () => {
		if (!canSend) {
			return
		}
		if (!sendChatMessage(draft.trim())) {
			// 刚好断线时保留草稿，状态行会给出原因。
			return
		}
		setDraft('')
		onSent()
	}

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key !== 'Enter' || event.shiftKey) {
			return
		}
		if (!enterSends) {
			return
		}

		const native = event.nativeEvent
		// keyCode 229 是组字态的 Enter；compositionend 的时间戳兜住 WebKit
		// 先结束组字、再派发 keydown 的顺序。
		if (
			composing.current ||
			native.isComposing ||
			native.keyCode === 229 ||
			performance.now() - compositionEndedAt.current < IME_ENTER_GUARD_MS
		) {
			return
		}

		event.preventDefault()
		send()
	}

	return (
		<div className="flex flex-col gap-1 px-8 pb-8">
			<div className="flex min-h-5 items-center justify-between gap-3 text-xs">
				<div className="flex min-w-0 items-center gap-1.5">
					{state === 'closed' ? (
						<>
							<span className="truncate text-destructive">
								{error?.message ?? '已断开'}
							</span>
							<Button
								variant="outline"
								size="xs"
								className="shrink-0"
								onClick={restartChat}
							>
								重新连接
							</Button>
						</>
					) : state === 'open' ? (
						error && (
							<span className="truncate text-destructive">{error.message}</span>
						)
					) : (
						<>
							<Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
							<span className="text-muted-foreground">
								{state === 'reconnecting' ? '重连中…' : '连接中…'}
							</span>
						</>
					)}
				</div>
				{count > COUNT_VISIBLE_AT && (
					<span
						className={cn(
							'shrink-0 tabular-nums',
							count > CHAT_TEXT_LIMIT
								? 'text-destructive'
								: 'text-muted-foreground',
						)}
					>
						{count} / {CHAT_TEXT_LIMIT}
					</span>
				)}
			</div>
			<div className="flex items-end gap-2">
				<Textarea
					ref={textareaRef}
					rows={1}
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					onKeyDown={onKeyDown}
					onCompositionStart={() => {
						composing.current = true
					}}
					onCompositionEnd={() => {
						composing.current = false
						compositionEndedAt.current = performance.now()
					}}
					placeholder="说点什么…"
					aria-label="消息"
					disabled={state !== 'open'}
					className="min-h-10 max-h-40 flex-1 resize-none overflow-y-auto py-2"
				/>
				<Button
					type="button"
					size="icon"
					variant="default"
					disabled={!canSend}
					onClick={send}
					aria-label="发送"
					className="size-10 shrink-0"
				>
					<SendHorizontal />
				</Button>
			</div>
		</div>
	)
}
