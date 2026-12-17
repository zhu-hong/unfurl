import { cn } from 'cn'
import { Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import type {
	TrackpadConnection,
	TrackpadConnectionSnapshot,
} from './connection'

const TEXT_LIMIT = 2000

type KeyboardSheetProps = {
	open: boolean
	onOpenChange: (open: boolean) => void
	connection: TrackpadConnection | null
	snapshot: TrackpadConnectionSnapshot
}

type Sending = 'text' | 'key' | null

function readViewport(): { height: number; bottom: number } {
	if (typeof window === 'undefined') {
		return { height: 0, bottom: 0 }
	}
	const viewport = window.visualViewport
	return {
		height: viewport?.height ?? window.innerHeight,
		bottom: viewport
			? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
			: 0,
	}
}

function useKeyboardViewport(): { height: number; bottom: number } {
	const [viewport, setViewport] = useState(readViewport)

	useEffect(() => {
		const visual = window.visualViewport
		const update = () => setViewport(readViewport())
		window.addEventListener('resize', update)
		visual?.addEventListener('resize', update)
		visual?.addEventListener('scroll', update)
		update()
		return () => {
			window.removeEventListener('resize', update)
			visual?.removeEventListener('resize', update)
			visual?.removeEventListener('scroll', update)
		}
	}, [])

	return viewport
}

export function KeyboardSheet({
	open,
	onOpenChange,
	connection,
	snapshot,
}: KeyboardSheetProps) {
	const [text, setText] = useState('')
	const [sending, setSending] = useState<Sending>(null)
	const [notice, setNotice] = useState('')
	const textareaRef = useRef<HTMLTextAreaElement>(null)
	const viewport = useKeyboardViewport()
	const connected = snapshot.state === 'open'

	useEffect(() => {
		if (!open) {
			return
		}
		setNotice('')
		const frame = window.requestAnimationFrame(() => {
			textareaRef.current?.focus()
		})
		return () => window.cancelAnimationFrame(frame)
	}, [open])

	let statusLine = notice
	if (sending === 'text') {
		statusLine = '正在输入…'
	} else if (sending === 'key') {
		statusLine = '正在回车…'
	} else if (!connected) {
		statusLine =
			snapshot.state === 'reconnecting'
				? '重连中…'
				: snapshot.state === 'connecting'
					? '连接中…'
					: (snapshot.error?.message ?? '已断开')
	}
	const statusIsError = !connected && snapshot.state === 'closed'

	const sendText = async () => {
		if (!connection || !connected || sending !== null || text.length === 0) {
			return
		}
		const sendingText = text
		setSending('text')
		setNotice('正在输入…')
		try {
			const chars = await connection.sendText(sendingText)
			setNotice(`已输入 ${chars} 字`)
			setText((current) => (current === sendingText ? '' : current))
		} catch (cause) {
			console.warn('触摸板发送文字失败', cause)
			setNotice(cause instanceof Error ? cause.message : '发送失败')
		} finally {
			setSending(null)
		}
	}

	const sendReturn = async () => {
		if (!connection || !connected || sending !== null) {
			return
		}
		setSending('key')
		setNotice('正在回车…')
		try {
			await connection.sendKey('enter')
			setNotice('已回车')
		} catch (cause) {
			console.warn('触摸板发送回车失败', cause)
			setNotice(cause instanceof Error ? cause.message : '发送失败')
		} finally {
			setSending(null)
		}
	}

	const canSend = connected && sending === null && text.length > 0

	return (
		<Sheet open={open} onOpenChange={onOpenChange}>
			<SheetContent
				side="bottom"
				className="mx-auto w-full max-w-md gap-0 overflow-y-auto rounded-t-xl p-0"
				style={{
					bottom: `${viewport.bottom}px`,
					maxHeight: `calc(${viewport.height}px - 1rem)`,
				}}
			>
				<SheetHeader>
					<SheetTitle>键盘输入</SheetTitle>
				</SheetHeader>
				<div className="flex flex-col gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
					<Textarea
						ref={textareaRef}
						value={text}
						onChange={(event) => {
							setText(event.target.value)
							if (sending === null) {
								setNotice('')
							}
						}}
						maxLength={TEXT_LIMIT}
						disabled={!connected}
						rows={3}
						placeholder="输入文字"
						aria-label="发送到 Mac 的文字"
						className="max-h-48 min-h-24 resize-none"
					/>
					<div className="flex min-h-4 items-center justify-between gap-3 text-xs">
						<span
							role={statusIsError ? 'alert' : 'status'}
							className={cn(
								'min-w-0 truncate',
								statusIsError ? 'text-destructive' : 'text-muted-foreground',
							)}
						>
							{statusLine}
						</span>
						<span className="shrink-0 text-muted-foreground tabular-nums">
							{text.length} / {TEXT_LIMIT}
						</span>
					</div>
					<div className="flex gap-2">
						<Button
							type="button"
							className="flex-1"
							disabled={!canSend}
							onClick={() => void sendText()}
						>
							{sending === 'text' && (
								<Loader2
									data-icon="inline-start"
									className="animate-spin motion-reduce:animate-none"
								/>
							)}
							发送到 Mac
						</Button>
						<Button
							type="button"
							variant="outline"
							disabled={!connected || sending !== null}
							onClick={() => void sendReturn()}
						>
							{sending === 'key' && (
								<Loader2
									data-icon="inline-start"
									className="animate-spin motion-reduce:animate-none"
								/>
							)}
							回车
						</Button>
					</div>
				</div>
			</SheetContent>
		</Sheet>
	)
}
