import { cn } from 'cn'
import { Loader2, Paperclip, Send } from 'lucide-react'
import {
	type ChangeEvent,
	type KeyboardEvent,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from 'react'
import { Button } from '@/components/ui/button'
import {
	InputGroup,
	InputGroupAddon,
	InputGroupTextarea,
} from '@/components/ui/input-group'
import { Progress } from '@/components/ui/progress'
import { formatBytes } from '@/lib/bytes'
import { CHAT_TEXT_LIMIT, type ChatError, type ChatState } from '@/lib/chat'
import { type UploadTask, useChatFileStore } from '@/lib/chat-file-store'
import { restartChat, sendChatMessage } from '@/lib/chat-session'
import {
	cancelChatUpload,
	pickAndSendFile,
	retryChatUpload,
	uploadChatFile,
} from '@/lib/chat-upload'
import { FileTag } from './file-badge'
import { fileExtensionTag, fileKind } from './file-kind'
import { countChars } from './messages'
import { SignalBand } from './signal-band'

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
	const fileInputRef = useRef<HTMLInputElement>(null)
	const uploads = useChatFileStore((store) => store.uploads)
	const [picking, setPicking] = useState(false)
	const [burst, setBurst] = useState(0)

	useEffect(() => {
		if (burst === 0) {
			return
		}
		const timer = window.setTimeout(() => setBurst(0), 480)
		return () => window.clearTimeout(timer)
	}, [burst])

	const inWails = typeof hasWails !== 'undefined' && hasWails
	const attachDisabled = state !== 'open' || picking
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
		setBurst((value) => value + 1)
		setDraft('')
		onSent()
	}

	const pickFile = () => {
		if (attachDisabled) {
			return
		}
		if (inWails) {
			setPicking(true)
			void pickAndSendFile().finally(() => setPicking(false))
			return
		}
		fileInputRef.current?.click()
	}

	const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
		const files = Array.from(event.target.files ?? [])
		// 清掉选择值，之后重选同一个文件也会触发 change。
		event.target.value = ''
		for (const file of files) {
			uploadChatFile(file)
		}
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
		<div className="flex flex-col gap-1">
			<input
				ref={fileInputRef}
				id="chat-file-input"
				name="chat-files"
				type="file"
				multiple
				hidden
				onChange={onFileChange}
			/>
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
			{uploads.length > 0 && <UploadList tasks={uploads} />}
			<InputGroup className="h-auto flex-col items-stretch gap-0 rounded-3xl bg-card px-2.5 py-2 text-card-foreground shadow-sm has-disabled:bg-card has-disabled:opacity-100 dark:has-disabled:bg-card">
				<SignalBand
					state={state}
					draftCount={count}
					burst={burst}
					className="mb-1.5"
				/>
				<div className="flex w-full items-end gap-2">
					<InputGroupAddon align="inline-start" className="shrink-0 p-0">
						<Button
							type="button"
							size="icon"
							variant="outline"
							disabled={attachDisabled}
							onClick={pickFile}
							aria-label="发送文件"
							className="size-10 shrink-0 rounded-full transition-transform hover:-rotate-12 motion-reduce:transition-none motion-reduce:hover:rotate-0"
						>
							{picking ? (
								<Loader2 className="animate-spin motion-reduce:animate-none" />
							) : (
								<Paperclip />
							)}
						</Button>
					</InputGroupAddon>
					<InputGroupTextarea
						ref={textareaRef}
						id="chat-message-input"
						name="message"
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
					<InputGroupAddon align="inline-end" className="shrink-0 p-0">
						<Button
							type="button"
							size="icon"
							variant="default"
							disabled={!canSend}
							onClick={send}
							aria-label="发送"
							className="size-11 shrink-0 rounded-full transition-transform hover:-translate-y-0.5 hover:-rotate-3 active:translate-y-0 active:scale-95 motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:hover:rotate-0 motion-reduce:active:scale-100"
						>
							<Send aria-hidden="true" />
						</Button>
					</InputGroupAddon>
				</div>
				{enterSends && (
					<div className="hidden w-full flex-wrap items-center gap-1.5 px-1 pt-1 text-xs text-muted-foreground sm:flex">
						<kbd className="rounded-sm border border-border bg-background px-1 py-0.5 font-mono text-xs leading-none">
							Enter
						</kbd>
						<span>发送</span>
						<span aria-hidden="true">·</span>
						<kbd className="rounded-sm border border-border bg-background px-1 py-0.5 font-mono text-xs leading-none">
							Shift
						</kbd>
						<span aria-hidden="true">+</span>
						<kbd className="rounded-sm border border-border bg-background px-1 py-0.5 font-mono text-xs leading-none">
							Enter
						</kbd>
						<span>换行</span>
					</div>
				)}
			</InputGroup>
		</div>
	)
}

function UploadList({ tasks }: { tasks: UploadTask[] }) {
	return (
		<div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
			{tasks.map((task) => (
				<UploadRow key={task.id} task={task} />
			))}
		</div>
	)
}

function UploadRow({ task }: { task: UploadTask }) {
	const percent =
		task.size > 0
			? Math.min(100, Math.round((task.loaded / task.size) * 100))
			: task.state === 'waiting'
				? 0
				: 100
	const failed = task.state === 'failed'
	const label =
		task.state === 'waiting'
			? '等待中'
			: task.state === 'hashing'
				? `读取中 ${percent}%`
				: task.state === 'uploading'
					? `上传中 ${percent}%`
					: task.state === 'finishing'
						? '校验中…'
						: task.state === 'ready'
							? '待发送'
							: '上传失败'
	const showProgress =
		task.state === 'hashing' ||
		task.state === 'uploading' ||
		task.state === 'finishing' ||
		task.state === 'failed'
	const kind = fileKind(task.name, task.mime)
	const tag = fileExtensionTag(task.name)

	return (
		<div className="flex flex-col gap-1 rounded-xl border border-border bg-background/60 px-2 py-1.5 text-xs">
			<div className="flex min-w-0 items-center gap-2">
				<FileTag kind={kind} label={tag} className="size-8 rounded-md" />
				<div className="min-w-0 flex-1">
					<div className="truncate font-medium" title={task.name}>
						{task.name}
					</div>
					<div
						className={cn(
							'truncate text-muted-foreground',
							failed && 'text-destructive',
						)}
					>
						{formatBytes(task.size)} · {label}
					</div>
				</div>
				<Button
					type="button"
					variant="ghost"
					size="xs"
					className="shrink-0"
					onClick={() => cancelChatUpload(task.id)}
				>
					取消
				</Button>
			</div>
			{showProgress && <Progress value={percent} />}
			{failed && (
				<div className="flex items-start justify-between gap-2">
					<span className="min-w-0 break-words text-destructive">
						{task.error ?? '上传失败'}
					</span>
					<Button
						type="button"
						variant="outline"
						size="xs"
						className="shrink-0"
						onClick={() => retryChatUpload(task.id)}
					>
						重试
					</Button>
				</div>
			)}
			{task.state === 'ready' && (
				<div className="flex justify-end">
					<Button
						type="button"
						variant="outline"
						size="xs"
						onClick={() => retryChatUpload(task.id)}
					>
						重试
					</Button>
				</div>
			)}
		</div>
	)
}
