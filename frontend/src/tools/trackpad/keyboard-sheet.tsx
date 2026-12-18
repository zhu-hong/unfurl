import { cn } from 'cn'
import { CornerDownLeft, Delete, Loader2 } from 'lucide-react'
import { type MouseEvent, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import {
	TRACKPAD_AWAKE,
	TRACKPAD_BAD_MESSAGE,
	type TrackpadConnection,
	type TrackpadConnectionSnapshot,
	type TrackpadKey,
	TrackpadRequestError,
} from './connection'

const TEXT_LIMIT = 2000

type KeyboardSheetProps = {
	open: boolean
	onOpenChange: (open: boolean) => void
	connection: TrackpadConnection | null
	snapshot: TrackpadConnectionSnapshot
}

type Sending = 'text' | TrackpadKey | null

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
	} else if (sending === 'enter') {
		statusLine = '正在回车…'
	} else if (sending === 'backspace') {
		statusLine = '正在退格…'
	} else if (!connected) {
		statusLine =
			snapshot.state === 'reconnecting'
				? '重连中…'
				: snapshot.state === 'connecting'
					? '连接中…'
					: (snapshot.error?.message ?? '已断开')
	}
	const statusIsError = !connected && snapshot.state === 'closed'
	const keepInputFocus = (event: MouseEvent<HTMLButtonElement>) => {
		event.preventDefault()
	}
	const reportSendFailure = (activity: string, cause: unknown) => {
		console.warn(`触摸板发送${activity}失败`, cause)
		if (
			cause instanceof TrackpadRequestError &&
			cause.code === TRACKPAD_BAD_MESSAGE
		) {
			setNotice('')
			return
		}
		setNotice(cause instanceof Error ? cause.message : '发送失败')
	}
	const isAwake = (cause: unknown): boolean =>
		cause instanceof TrackpadRequestError && cause.code === TRACKPAD_AWAKE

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
			if (isAwake(cause)) {
				setNotice('已唤醒屏幕，请再点一次发送')
				return
			}
			reportSendFailure('文字', cause)
		} finally {
			setSending(null)
		}
	}

	const sendKeyTap = async (key: TrackpadKey) => {
		if (!connection || !connected || sending !== null) {
			return
		}
		const label = key === 'enter' ? '回车' : '退格'
		setSending(key)
		setNotice(`正在${label}…`)
		try {
			await connection.sendKey(key)
			setNotice(`已${label}`)
		} catch (cause) {
			if (isAwake(cause)) {
				setNotice(`已唤醒屏幕，请再点一次${label}`)
				return
			}
			reportSendFailure(label, cause)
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
						id="trackpad-keyboard-text"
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
					<div className="grid grid-cols-2 gap-2">
						<Button
							type="button"
							className="col-span-2"
							disabled={!canSend}
							onMouseDown={keepInputFocus}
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
						{/* 功能键固定为退格和回车。 */}
						<Button
							type="button"
							variant="outline"
							disabled={!connected || sending !== null}
							onMouseDown={keepInputFocus}
							onClick={() => void sendKeyTap('backspace')}
						>
							{sending === 'backspace' ? (
								<Loader2
									data-icon="inline-start"
									className="animate-spin motion-reduce:animate-none"
								/>
							) : (
								<Delete data-icon="inline-start" />
							)}
							退格
						</Button>
						<Button
							type="button"
							variant="outline"
							disabled={!connected || sending !== null}
							onMouseDown={keepInputFocus}
							onClick={() => void sendKeyTap('enter')}
						>
							{sending === 'enter' ? (
								<Loader2
									data-icon="inline-start"
									className="animate-spin motion-reduce:animate-none"
								/>
							) : (
								<CornerDownLeft data-icon="inline-start" />
							)}
							回车
						</Button>
					</div>
				</div>
			</SheetContent>
		</Sheet>
	)
}
