import { Browser, Clipboard } from '@wailsio/runtime'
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
	updateSubscription,
} from './api'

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

// Wails 的 WebView 与普通浏览器要走不同的打开方式。这里只做能力检测，
// 不 import 任何 Go 侧服务。
function isWailsRuntime(): boolean {
	const candidate = window as Window & {
		chrome?: { webview?: unknown }
		webkit?: { messageHandlers?: { external?: unknown } }
	}
	return Boolean(
		candidate.chrome?.webview || candidate.webkit?.messageHandlers?.external,
	)
}

function openInBrowser(url: string) {
	if (isWailsRuntime()) {
		try {
			void Browser.OpenURL(url).catch(() => {
				window.open(url, '_blank', 'noopener')
			})
			return
		} catch {
			// 退回普通浏览器的方式。
		}
	}
	window.open(url, '_blank', 'noopener')
}

async function copyText(text: string): Promise<boolean> {
	if (isWailsRuntime()) {
		try {
			await Clipboard.SetText(text)
			return true
		} catch {
			// 退回浏览器剪贴板。
		}
	}
	try {
		await navigator.clipboard.writeText(text)
		return true
	} catch {
		return false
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
	busy: boolean
	onRefresh: () => void
	onDownload: () => void
	onEdit: () => void
	onDelete: () => void
}

function SubscriptionRow({
	sub,
	busy,
	onRefresh,
	onDownload,
	onEdit,
	onDelete,
}: RowProps) {
	return (
		<Card size="sm">
			<CardContent className="flex flex-col gap-2">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0">
						<p className="truncate text-sm font-medium">{sub.name}</p>
						<p
							className="truncate text-xs text-muted-foreground"
							title={sub.url}
						>
							{sub.url}
						</p>
					</div>
					<div className="flex shrink-0 gap-1">
						<ActionButton label="更新" disabled={busy} onClick={onRefresh}>
							<RefreshCw className={busy ? 'animate-spin' : undefined} />
						</ActionButton>
						<ActionButton label="下载" disabled={busy} onClick={onDownload}>
							<Download />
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
					<span>更新于 {formatTime(sub.updatedAt)}</span>
				</div>
			</CardContent>
		</Card>
	)
}

export function FengbaoSubscriptions() {
	const { data, error, isLoading, mutate } = useSWR<Subscription[]>(
		'/api/fengbao/subscriptions',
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

	const [downloading, setDownloading] = useState<Subscription | null>(null)
	const [copied, setCopied] = useState(false)
	const copiedTimer = useRef<number | null>(null)

	useEffect(() => {
		return () => {
			if (copiedTimer.current !== null) {
				window.clearTimeout(copiedTimer.current)
			}
		}
	}, [])

	const markCopied = () => {
		setCopied(true)
		if (copiedTimer.current !== null) {
			window.clearTimeout(copiedTimer.current)
		}
		copiedTimer.current = window.setTimeout(() => setCopied(false), 1500)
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
			setAddError(cause instanceof Error ? cause.message : '添加失败')
		} finally {
			setAdding(false)
		}
	}

	const refresh = async (sub: Subscription) => {
		if (refreshingId !== null) {
			return
		}
		setRefreshingId(sub.id)
		try {
			await refreshSubscription(sub.id)
			await mutate()
		} catch {
			// request 默认弹错误 toast。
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
		} catch {
			// request 默认弹错误 toast。
		} finally {
			setDeletingBusy(false)
		}
	}

	const openDownload = (sub: Subscription) => {
		setCopied(false)
		setDownloading(sub)
	}

	const copyLink = async () => {
		if (!downloading) {
			return
		}
		if (await copyText(playlistUrl(downloading.id))) {
			markCopied()
			return
		}
		toast.add({ type: 'error', title: '复制失败，请手动选中地址' })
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
								busy={refreshingId === sub.id}
								onRefresh={() => void refresh(sub)}
								onDownload={() => openDownload(sub)}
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
					下载链接由本机服务提供，播放时 Unfurl
					需要保持运行；同一个地址也能填进播放器当订阅源。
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

			<Dialog
				open={downloading !== null}
				onOpenChange={(open) => {
					if (!open) {
						setDownloading(null)
					}
				}}
			>
				<DialogContent className="sm:max-w-lg">
					<DialogHeader>
						<DialogTitle>下载 m3u</DialogTitle>
						<DialogDescription>
							浏览器打开后会自动下载；播放时 Unfurl 需要保持运行。这个地址也能
							直接填进播放器当订阅源。
						</DialogDescription>
					</DialogHeader>
					<div className="flex gap-2">
						<Input
							readOnly
							value={downloading ? playlistUrl(downloading.id) : ''}
							className="font-mono text-xs"
							aria-label="m3u 下载地址"
							onFocus={(event) => event.currentTarget.select()}
						/>
						<Button
							variant="outline"
							size="icon"
							aria-label={copied ? '已复制' : '复制链接'}
							onClick={() => void copyLink()}
						>
							{copied ? <Check /> : <Copy />}
						</Button>
					</div>
					<DialogFooter>
						<Button variant="outline" onClick={() => setDownloading(null)}>
							关闭
						</Button>
						<Button
							onClick={() => {
								if (downloading) {
									openInBrowser(playlistUrl(downloading.id))
								}
							}}
						>
							<Download />
							在浏览器打开
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</TooltipProvider>
	)
}
