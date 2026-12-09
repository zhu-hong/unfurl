import {
	type Announcements,
	closestCenter,
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	MouseSensor,
	type ScreenReaderInstructions,
	TouchSensor,
	type UniqueIdentifier,
	useSensor,
	useSensors,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
	arrayMove,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
	Check,
	Copy,
	Download,
	Loader2,
	Play,
	Plus,
	RefreshCw,
	Trash2,
} from 'lucide-react'
import {
	type ComponentProps,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react'
import useSWR from 'swr'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/toast'
import { play as openPlayer } from '@/lib/player'
import {
	addSubscription,
	deleteSubscription,
	listSubscriptions,
	playlistUrl,
	refreshSubscription,
	reorderSubscriptions,
	type Subscription,
	saveSubscription,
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

// 只在 Wails 里调用：WebView 不能直接跳外链，交给系统浏览器。
// 普通浏览器由 <a target="_blank"> 自己开。
async function openExternal(url: string) {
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
		<Button
			type="button"
			variant="ghost"
			size="icon-sm"
			{...props}
			aria-label={label}
		>
			{children}
		</Button>
	)
}

type RowProps = {
	sub: Subscription
	now: number
	busy: boolean
	refreshing: boolean
	saving: boolean
	playing: boolean
	copied: boolean
	onRefresh: () => void
	onDownload: () => void
	onCopy: () => void
	onPlay: () => void
	onDelete: () => void
}

function SubscriptionRow({
	sub,
	now,
	busy,
	refreshing,
	saving,
	playing,
	copied,
	onRefresh,
	onDownload,
	onCopy,
	onPlay,
	onDelete,
}: RowProps) {
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: sub.id, disabled: busy })

	// 同一个节点既是拖拽节点也是键盘激活节点；给了激活节点，键盘事件才只
	// 在卡片本身获得焦点时触发，不会吞掉里面按钮和链接的空格/回车。
	const setRefs = useCallback(
		(node: HTMLDivElement | null) => {
			setNodeRef(node)
			setActivatorNodeRef(node)
		},
		[setNodeRef, setActivatorNodeRef],
	)

	return (
		<Card
			ref={setRefs}
			style={{ transform: CSS.Transform.toString(transform), transition }}
			{...attributes}
			{...listeners}
			role="group"
			tabIndex={0}
			aria-roledescription="可拖动排序"
			aria-label={`${sub.name}，拖动排序`}
			size="sm"
			className={[
				'cursor-grab focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
				isDragging ? 'cursor-grabbing shadow-lg ring-2 ring-ring/40' : '',
			].join(' ')}
		>
			<CardContent className="flex flex-col gap-2">
				<div className="flex items-start justify-between gap-3">
					<div className="min-w-0">
						<a
							href={sub.url}
							target="_blank"
							rel="noreferrer"
							className="block max-w-full truncate rounded-sm text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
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
						<ActionButton label="播放" disabled={busy} onClick={onPlay}>
							{playing ? <Loader2 className="animate-spin" /> : <Play />}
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

	const [playingId, setPlayingId] = useState<string | null>(null)

	const [deleting, setDeleting] = useState<Subscription | null>(null)
	const [deletingBusy, setDeletingBusy] = useState(false)

	const [savingId, setSavingId] = useState<string | null>(null)
	const [copiedId, setCopiedId] = useState<string | null>(null)
	const [reordering, setReordering] = useState(false)
	const copiedTimer = useRef<number | null>(null)
	const lastDragEnd = useRef(0)
	const [now, setNow] = useState(() => Date.now())

	const sensors = useSensors(
		useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
		useSensor(TouchSensor, {
			activationConstraint: { delay: 250, tolerance: 5 },
		}),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	)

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

	useEffect(() => {
		const suppressDragClick = (event: MouseEvent) => {
			if (Date.now() - lastDragEnd.current > 250) {
				return
			}
			// dnd-kit 只在捕获阶段 stopPropagation，挡不住 <a> 的默认跳转；
			// 拖动刚结束时补一次 preventDefault，避免误开详情页。
			event.preventDefault()
			event.stopPropagation()
		}
		document.addEventListener('click', suppressDragClick, true)
		return () => document.removeEventListener('click', suppressDragClick, true)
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
		if (refreshingId !== null || savingId !== null || playingId !== null) {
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
		if (savingId !== null || refreshingId !== null || playingId !== null) {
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

	const play = async (sub: Subscription) => {
		if (playingId !== null || refreshingId !== null || savingId !== null) {
			return
		}
		setPlayingId(sub.id)
		try {
			await openPlayer(playlistUrl(sub.id, true))
		} catch (cause) {
			console.error('打开播放器失败', cause)
			toast.add({ type: 'error', title: '打开播放器失败' })
		} finally {
			setPlayingId(null)
		}
	}

	const move = async (next: Subscription[]) => {
		const previous = data ?? []
		setReordering(true)
		try {
			await mutate(next, {
				optimisticData: next,
				populateCache: true,
				revalidate: false,
			})
			await reorderSubscriptions(next.map((sub) => sub.id))
		} catch (cause) {
			console.error('保存订阅排序失败', cause)
			// 失败时先回到本地旧顺序，再让 SWR 拉一次服务端真实顺序。
			await mutate(previous, {
				optimisticData: previous,
				populateCache: true,
				revalidate: true,
			})
		} finally {
			setReordering(false)
		}
	}

	const handleDragEnd = (event: DragEndEvent) => {
		lastDragEnd.current = Date.now()
		if (!data || reordering) {
			return
		}
		const { active, over } = event
		if (!over || active.id === over.id) {
			return
		}
		const oldIndex = data.findIndex((sub) => sub.id === active.id)
		const newIndex = data.findIndex((sub) => sub.id === over.id)
		if (oldIndex < 0 || newIndex < 0) {
			return
		}
		void move(arrayMove(data, oldIndex, newIndex))
	}

	const nameOf = (id: UniqueIdentifier) =>
		data?.find((sub) => sub.id === id)?.name ?? '卡片'

	const announcements: Announcements = {
		onDragStart({ active }) {
			return `已拿起 ${nameOf(active.id)}`
		},
		onDragOver({ active, over }) {
			return over
				? `${nameOf(active.id)} 移到了 ${nameOf(over.id)} 的位置`
				: `${nameOf(active.id)} 移出了列表`
		},
		onDragEnd({ active, over }) {
			return over
				? `${nameOf(active.id)} 已放下，位于 ${nameOf(over.id)} 的位置`
				: `${nameOf(active.id)} 已放下`
		},
		onDragCancel({ active }) {
			return `已取消拖动 ${nameOf(active.id)}`
		},
	}

	const screenReaderInstructions: ScreenReaderInstructions = {
		draggable:
			'按空格键拿起卡片，用上下方向键移动，按空格键放下，按 Escape 取消。',
	}

	const listError = error instanceof Error ? error.message : null

	return (
		<>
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
					<DndContext
						sensors={sensors}
						collisionDetection={closestCenter}
						modifiers={[restrictToVerticalAxis]}
						accessibility={{ announcements, screenReaderInstructions }}
						onDragEnd={handleDragEnd}
					>
						<SortableContext
							items={data.map((sub) => sub.id)}
							strategy={verticalListSortingStrategy}
						>
							<div className="flex flex-col gap-2">
								{data.map((sub) => (
									<SubscriptionRow
										key={sub.id}
										sub={sub}
										now={now}
										busy={
											refreshingId !== null ||
											savingId !== null ||
											playingId !== null ||
											reordering
										}
										refreshing={refreshingId === sub.id}
										saving={savingId === sub.id}
										playing={playingId === sub.id}
										copied={copiedId === sub.id}
										onRefresh={() => void refresh(sub)}
										onDownload={() => void download(sub)}
										onCopy={() => void copyLink(sub)}
										onPlay={() => void play(sub)}
										onDelete={() => setDeleting(sub)}
									/>
								))}
							</div>
						</SortableContext>
					</DndContext>
				) : listError ? null : (
					<p className="text-sm text-muted-foreground">
						还没有订阅。把暴风资源详情页链接粘到上面。
					</p>
				)}
			</div>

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
		</>
	)
}
