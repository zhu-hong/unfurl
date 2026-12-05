import {
	Check,
	Copy,
	Download,
	Loader2,
	Pencil,
	Plus,
	RefreshCw,
	Trash2,
} from 'lucide-react'
import { type ComponentProps, useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/toast'
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from '@/components/ui/tooltip'
import {
	addSubscription,
	deleteSubscription,
	listSubscriptions,
	playlistUrl,
	refreshSubscription,
	type Subscription,
	saveSubscription,
	updateSubscription,
} from './api'

const relativeTime = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' })

// formatRelativeTime 用 timeago 的口吻；title 里再给绝对时间，悬停可查。
function formatRelativeTime(value: string, now: number): string {
	const date = new Date(value)
	if (Number.isNaN(date.getTime())) {
		return value
	}
	const seconds = Math.floor((date.getTime() - now) / 1000)
	if (seconds >= 0) {
		return '刚刚'
	}
	const abs = Math.abs(seconds)
	if (abs < 60) {
		return '刚刚'
	}
	if (abs < 3600) {
		return relativeTime.format(-Math.floor(abs / 60), 'minute')
	}
	if (abs < 86400) {
		return relativeTime.format(-Math.floor(abs / 3600), 'hour')
	}
	if (abs < 86400 * 30) {
		return relativeTime.format(-Math.floor(abs / 86400), 'day')
	}
	if (abs < 86400 * 365) {
		return relativeTime.format(-Math.floor(abs / (86400 * 30)), 'month')
	}
	return relativeTime.format(-Math.floor(abs / (86400 * 365)), 'year')
}

function formatTime(value: string): string {
	const date = new Date(value)
	if (Number.isNaN(date.getTime())) {
		return value
	}
	const pad = (part: number) => String(part).padStart(2, '0')
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
		date.getDate(),
	)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// Wails 的 WebView 不能直接跳外链，交给系统浏览器；普通浏览器用 <a> 自己开。
async function openExternal(url: string) {
	if (!hasWails) {
		window.open(url, '_blank', 'noopener')
		return
	}
	try {
		const { Browser } = await import('@wailsio/runtime')
		await Browser.OpenURL(url)
	} catch (cause) {
		console.error('打开详情页失败', cause)
		toast.add({ type: 'error', title: '打开详情页失败' })
	}
}

function ActionButton({
	label,
	children,
	...props
}: ComponentProps<typeof Button> & { label: string }) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						{...props}
						aria-label={label}
					>
						{children}
					</Button>
				}
			/>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	)
}

type RowProps = {
	sub: Subscription
	now: number
	busy: boolean
	refreshing: boolean
	saving: boolean
	copied: boolean
	onRefresh: () => void
	onDownload: () => void
	onCopy: () => void
	onEdit: () => void
	onDelete: () => void
}

function SubscriptionRow({
	sub,
	now,
	busy,
	refreshing,
	saving,
	copied,
	onRefresh,
	onDownload,
	onCopy,
	onEdit,
	onDelete,
}: RowProps) {
	return (
		<Card size="sm">
			<CardContent className="flex flex-col gap-2">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0">
						<a
							href={sub.url}
							target="_blank"
							rel="noreferrer"
							className="block max-w-full truncate rounded-sm text-sm font-medium hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
							onClick={(event) => {
								if (hasWails) {
									event.preventDefault()
									void openExternal(sub.url)
								}
							}}
						>
							{sub.name}
						</a>
					</div>
					<div className="flex shrink-0 gap-1">
						<ActionButton label="下载" disabled={busy} onClick={onDownload}>
							{saving ? <Loader2 className="animate-spin" /> : <Download />}
						</ActionButton>
						<ActionButton
							label={copied ? '已复制' : '复制下载链接'}
							disabled={busy}
							onClick={onCopy}
						>
							{copied ? <Check /> : <Copy />}
						</ActionButton>
						<ActionButton label="编辑" disabled={busy} onClick={onEdit}>
							<Pencil />
						</ActionButton>
						<ActionButton label="删除" disabled={busy} onClick={onDelete}>
							<Trash2 className="text-destructive" />
						</ActionButton>
					</div>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
					<span>{sub.episodeCount} 个条目</span>
					<span className="flex items-center gap-1">
						<span title={formatTime(sub.updatedAt)}>
							上次抓取 {formatRelativeTime(sub.updatedAt, now)}
						</span>
						<ActionButton
							label="更新"
							size="icon-xs"
							disabled={busy}
							onClick={onRefresh}
						>
							<RefreshCw className={refreshing ? 'animate-spin' : undefined} />
						</ActionButton>
					</span>
				</div>
			</CardContent>
		</Card>
	)
}

export function BfSubscriptions() {
	const { data, error, isLoading, mutate } = useSWR<Subscription[]>(
		'/api/bf/subscriptions',
		() => listSubscriptions(),
	)
	const [url, setUrl] = useState('')
	const [adding, setAdding] = useState(false)
	const [addError, setAddError] = useState<string | null>(null)

	const [refreshingId, setRefreshingId] = useState<string | null>(null)

	const [editing, setEditing] = useState<Subscription | null>(null)
	const [editName, setEditName] = useState('')
	const [editURL, setEditURL] = useState('')
	const [editError, setEditError] = useState<string | null>(null)
	const [savingEdit, setSavingEdit] = useState(false)

	const [deleting, setDeleting] = useState<Subscription | null>(null)
	const [deletingBusy, setDeletingBusy] = useState(false)

	const [savingId, setSavingId] = useState<string | null>(null)
	const [copiedId, setCopiedId] = useState<string | null>(null)
	const copiedTimer = useRef<number | null>(null)
	const [now, setNow] = useState(() => Date.now())

	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 30_000)
		return () => window.clearInterval(timer)
	}, [])

	useEffect(() => {
		return () => {
			if (copiedTimer.current !== null) {
				window.clearTimeout(copiedTimer.current)
			}
		}
	}, [])

	const markCopied = (id: string) => {
		setCopiedId(id)
		if (copiedTimer.current !== null) {
			window.clearTimeout(copiedTimer.current)
		}
		copiedTimer.current = window.setTimeout(() => setCopiedId(null), 1500)
	}

	const add = async () => {
		const trimmed = url.trim()
		if (!trimmed || adding) {
			return
		}
		setAdding(true)
		setAddError(null)
		try {
			await addSubscription(trimmed)
			setUrl('')
			await mutate()
		} catch (cause) {
			console.error('添加订阅失败', cause)
			setAddError(cause instanceof Error ? cause.message : '添加失败')
		} finally {
			setAdding(false)
		}
	}

	const refresh = async (sub: Subscription) => {
		if (refreshingId !== null || savingId !== null) {
			return
		}
		setRefreshingId(sub.id)
		try {
			await refreshSubscription(sub.id)
			await mutate()
		} catch (cause) {
			// request 默认弹错误 toast，这里只补控制台痕迹。
			console.error('刷新订阅失败', cause)
		} finally {
			setRefreshingId(null)
		}
	}

	const openEdit = (sub: Subscription) => {
		setEditing(sub)
		setEditName(sub.name)
		setEditURL(sub.url)
		setEditError(null)
	}

	const saveEdit = async () => {
		if (!editing || savingEdit) {
			return
		}
		const name = editName.trim()
		const pageURL = editURL.trim()
		if (!name || !pageURL) {
			setEditError('名称和链接都不能为空')
			return
		}
		setSavingEdit(true)
		setEditError(null)
		try {
			await updateSubscription(editing.id, { name, url: pageURL })
			setEditing(null)
			await mutate()
		} catch (cause) {
			console.error('保存订阅失败', cause)
			setEditError(cause instanceof Error ? cause.message : '保存失败')
		} finally {
			setSavingEdit(false)
		}
	}

	const confirmDelete = async () => {
		if (!deleting || deletingBusy) {
			return
		}
		setDeletingBusy(true)
		try {
			await deleteSubscription(deleting.id)
			setDeleting(null)
			await mutate()
		} catch (cause) {
			// request 默认弹错误 toast，这里只补控制台痕迹。
			console.error('删除订阅失败', cause)
		} finally {
			setDeletingBusy(false)
		}
	}

	const download = async (sub: Subscription) => {
		if (savingId !== null || refreshingId !== null) {
			return
		}
		if (!hasWails) {
			window.open(playlistUrl(sub.id), '_blank', 'noopener')
			return
		}
		setSavingId(sub.id)
		try {
			await saveSubscription(sub.id)
		} catch (cause) {
			// request 默认弹错误 toast，这里只补控制台痕迹。
			console.error('保存订阅文件失败', cause)
		} finally {
			setSavingId(null)
		}
	}

	const copyLink = async (sub: Subscription) => {
		const link = playlistUrl(sub.id)
		let copied = false
		if (hasWails) {
			try {
				const { Clipboard } = await import('@wailsio/runtime')
				await Clipboard.SetText(link)
				copied = true
			} catch (cause) {
				console.warn('Wails 剪贴板写入失败，改用浏览器剪贴板', cause)
			}
		}
		if (!copied) {
			try {
				await navigator.clipboard.writeText(link)
			} catch (cause) {
				console.error('复制 m3u 下载链接失败', cause)
				toast.add({ type: 'error', title: '复制失败，请手动选中链接' })
				return
			}
		}
		markCopied(sub.id)
	}

	const listError = error instanceof Error ? error.message : null

	return (
		<TooltipProvider>
			<div className="flex flex-col gap-4">
				<form
					className="flex gap-2"
					onSubmit={(event) => {
						event.preventDefault()
						void add()
					}}
				>
					<Input
						value={url}
						onChange={(event) => setUrl(event.target.value)}
						placeholder="https://bfzy5.tv/index.php/vod/detail/id/…"
						disabled={adding}
						spellCheck={false}
						aria-label="暴风资源详情页链接"
					/>
					<Button type="submit" disabled={adding || url.trim() === ''}>
						{adding ? (
							<>
								<Loader2 className="animate-spin" />
								解析中
							</>
						) : (
							<>
								<Plus />
								添加
							</>
						)}
					</Button>
				</form>

				{addError ? (
					<p className="text-sm text-destructive" role="alert">
						{addError}
					</p>
				) : null}

				{listError ? (
					<div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
						<span className="min-w-0 truncate">{listError}</span>
						<Button variant="outline" size="sm" onClick={() => void mutate()}>
							重试
						</Button>
					</div>
				) : null}

				{isLoading && !data ? (
					<div className="flex flex-col gap-2">
						{Array.from({ length: 3 }, (_, index) => (
							<Skeleton key={index} className="h-24 w-full" />
						))}
					</div>
				) : data && data.length > 0 ? (
					<div className="flex flex-col gap-2">
						{data.map((sub) => (
							<SubscriptionRow
								key={sub.id}
								sub={sub}
								now={now}
								busy={refreshingId !== null || savingId !== null}
								refreshing={refreshingId === sub.id}
								saving={savingId === sub.id}
								copied={copiedId === sub.id}
								onRefresh={() => void refresh(sub)}
								onDownload={() => void download(sub)}
								onCopy={() => void copyLink(sub)}
								onEdit={() => openEdit(sub)}
								onDelete={() => setDeleting(sub)}
							/>
						))}
					</div>
				) : listError ? null : (
					<p className="text-sm text-muted-foreground">
						还没有订阅。把暴风资源详情页链接粘到上面。
					</p>
				)}

				<p className="text-xs text-muted-foreground">
					播放时 Unfurl 需要保持运行；同一个地址也能填进播放器当订阅源。
				</p>
			</div>

			<Dialog
				open={editing !== null}
				onOpenChange={(open) => {
					if (!open) {
						setEditing(null)
					}
				}}
			>
				<DialogContent className="sm:max-w-md">
					<DialogHeader>
						<DialogTitle>编辑订阅</DialogTitle>
						<DialogDescription>
							改链接会重新抓取页面；只改名称不会。
						</DialogDescription>
					</DialogHeader>
					<div className="flex flex-col gap-3">
						<label className="flex flex-col gap-1.5 text-sm">
							<span className="font-medium">名称</span>
							<Input
								value={editName}
								onChange={(event) => setEditName(event.target.value)}
								disabled={savingEdit}
								aria-label="订阅名称"
							/>
						</label>
						<label className="flex flex-col gap-1.5 text-sm">
							<span className="font-medium">详情页链接</span>
							<Input
								value={editURL}
								onChange={(event) => setEditURL(event.target.value)}
								disabled={savingEdit}
								spellCheck={false}
								aria-label="详情页链接"
							/>
						</label>
						{editError ? (
							<p className="text-sm text-destructive" role="alert">
								{editError}
							</p>
						) : null}
					</div>
					<DialogFooter>
						<Button
							variant="outline"
							disabled={savingEdit}
							onClick={() => setEditing(null)}
						>
							取消
						</Button>
						<Button
							disabled={savingEdit || !editName.trim() || !editURL.trim()}
							onClick={() => void saveEdit()}
						>
							{savingEdit ? <Loader2 className="animate-spin" /> : null}
							保存
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			<Dialog
				open={deleting !== null}
				onOpenChange={(open) => {
					if (!open) {
						setDeleting(null)
					}
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>删除订阅？</DialogTitle>
						<DialogDescription>
							只删除本机记录，不影响暴风资源页面。已下载的 m3u 仍然可用，但不会
							再更新。
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							variant="outline"
							disabled={deletingBusy}
							onClick={() => setDeleting(null)}
						>
							取消
						</Button>
						<Button
							variant="destructive"
							disabled={deletingBusy}
							onClick={() => void confirmDelete()}
						>
							{deletingBusy ? <Loader2 className="animate-spin" /> : null}
							删除
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</TooltipProvider>
	)
}
