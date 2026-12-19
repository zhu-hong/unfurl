import { cn } from 'cn'
import { CircleCheck, Download, Loader2, RotateCw } from 'lucide-react'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button, buttonVariants } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { formatBytes } from '@/lib/bytes'
import type { ChatFile } from '@/lib/chat'
import { startChatDownload } from '@/lib/chat-download'
import { type DownloadTask, useChatFileStore } from '@/lib/chat-file-store'
import { FileTag } from './file-badge'
import { fileExtensionTag, fileKind } from './file-kind'
import { useMessageEnterClass } from './use-message-enter'

const fileActionClass =
	'h-7 w-7 rounded-full border border-current/20 bg-transparent text-current hover:bg-current/10 hover:text-current'

type FileBubbleProps = {
	file: ChatFile
	own: boolean
	tail: boolean
}

// FileBubble 是文件消息的气泡：类型签、文件名、大小和按环境分支的下载操作。
export function FileBubble({ file, own, tail }: FileBubbleProps) {
	const download = useChatFileStore((state) => state.downloads[file.url])
	const inWails = typeof hasWails !== 'undefined' && hasWails
	const percent =
		download && download.total > 0
			? Math.min(100, Math.round((download.received / download.total) * 100))
			: null
	const kind = fileKind(file.name, file.mime)
	const tag = fileExtensionTag(file.name)
	const enterClass = useMessageEnterClass()

	return (
		<Bubble
			align={own ? 'end' : 'start'}
			variant={own ? 'ink' : 'paper'}
			className={cn(enterClass, 'max-w-[82%]')}
		>
			<BubbleContent
				className={cn(
					'rounded-3xl px-4 py-2.5',
					tail && (own ? 'rounded-br-sm' : 'rounded-bl-sm'),
				)}
			>
				<div className="flex min-w-0 items-center gap-3">
					<FileTag kind={kind} label={tag} />
					<div className="min-w-0 flex-1">
						<div className="truncate text-sm font-semibold" title={file.name}>
							{file.name}
						</div>
						<div
							className={cn(
								'font-mono text-xs tabular-nums',
								own ? 'opacity-75' : 'text-muted-foreground',
							)}
						>
							{tag} · {formatBytes(file.size)}
						</div>
					</div>
					{inWails ? (
						<WailsDownloadAction file={file} own={own} download={download} />
					) : (
						<a
							href={file.url}
							download={file.name}
							aria-label={`下载：${file.name}`}
							className={cn(
								buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
								fileActionClass,
							)}
						>
							<Download aria-hidden="true" />
						</a>
					)}
				</div>
				{inWails && download?.state === 'downloading' && (
					<div className="flex min-w-0 items-center gap-2 pt-1">
						<Progress value={percent ?? 0} className="min-w-0 flex-1" />
						<span
							className={cn(
								'shrink-0 text-xs tabular-nums',
								own ? 'opacity-80' : 'text-muted-foreground',
							)}
						>
							{percent !== null
								? `${percent}%`
								: formatBytes(download.received)}
						</span>
					</div>
				)}
				{inWails && download?.state === 'failed' && download.message && (
					<div
						className={cn(
							'max-w-full break-words pt-1 text-xs',
							own ? 'opacity-90' : 'text-destructive',
						)}
					>
						{download.message}
					</div>
				)}
			</BubbleContent>
		</Bubble>
	)
}

type WailsDownloadActionProps = {
	file: ChatFile
	own: boolean
	download?: DownloadTask
}

function WailsDownloadAction({
	file,
	own,
	download,
}: WailsDownloadActionProps) {
	if (!download) {
		return (
			<Button
				type="button"
				variant="ghost"
				size="icon-sm"
				className={fileActionClass}
				aria-label={`下载：${file.name}`}
				onClick={() => void startChatDownload(file)}
			>
				<Download aria-hidden="true" />
			</Button>
		)
	}
	switch (download.state) {
		case 'starting':
			return (
				<Button type="button" variant="outline" size="xs" disabled>
					<Loader2 className="animate-spin motion-reduce:animate-none" />
					准备中
				</Button>
			)
		case 'downloading':
			return null
		case 'done':
			return (
				<span
					className={cn(
						'flex shrink-0 items-center gap-1 text-xs',
						own ? 'opacity-90' : 'text-muted-foreground',
					)}
				>
					<CircleCheck className="size-3.5" />
					已保存
				</span>
			)
		case 'failed':
			return (
				<Button
					type="button"
					variant="outline"
					size="xs"
					aria-label={`重试下载：${file.name}`}
					onClick={() => void startChatDownload(file)}
				>
					<RotateCw />
					重试
				</Button>
			)
	}
}
