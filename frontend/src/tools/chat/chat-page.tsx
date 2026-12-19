import { cn } from 'cn'
import { ArrowDown } from 'lucide-react'
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyContent,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from '@/components/ui/empty'
import { useChatStore } from '@/lib/chat-store'
import { useUserStore } from '@/lib/user'
import { Composer } from './composer'
import { MessageList } from './message-list'
import { buildTimeline, countAfterEntry } from './messages'
import { SignalBand } from './signal-band'

// 离底部小于这个距离就当作“在底部”，新消息继续跟随。
const STICK_THRESHOLD = 48

export function ChatPage() {
	const state = useChatStore((store) => store.state)
	const entries = useChatStore((store) => store.entries)
	const error = useChatStore((store) => store.error)
	const selfId = useUserStore((store) => store.id)

	const timeline = useMemo(() => buildTimeline(entries), [entries])
	const viewportRef = useRef<HTMLDivElement>(null)
	const stickRef = useRef(true)
	const savedTopRef = useRef(0)
	const anchorIdRef = useRef<string | null>(null)
	const returningRef = useRef(false)
	const lastReturnTopRef = useRef(0)
	const [atBottom, setAtBottom] = useState(true)
	const [newCount, setNewCount] = useState(0)
	const [countEntering, setCountEntering] = useState(false)
	const countEnteredRef = useRef(false)
	const composerRef = useRef<HTMLTextAreaElement>(null)
	const lastEntryId = entries.length > 0 ? entries[entries.length - 1].id : null
	const hasTimeline = timeline.length > 0

	const scrollToBottom = useCallback(() => {
		const viewport = viewportRef.current
		if (!viewport) {
			return
		}
		viewport.scrollTop = viewport.scrollHeight
		stickRef.current = true
		returningRef.current = false
		anchorIdRef.current = lastEntryId
		setAtBottom(true)
		setNewCount(0)
	}, [lastEntryId])

	const jumpToBottom = () => {
		const viewport = viewportRef.current
		if (!viewport) {
			return
		}
		stickRef.current = true
		anchorIdRef.current = lastEntryId
		setAtBottom(true)
		setNewCount(0)
		lastReturnTopRef.current = viewport.scrollTop

		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			returningRef.current = false
			viewport.scrollTop = viewport.scrollHeight
			return
		}

		returningRef.current = true
		viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' })
	}

	const onScroll = () => {
		const viewport = viewportRef.current
		// 藏起来时布局盒没了，这时读到的归零值不算数。
		if (!viewport || viewport.offsetParent === null) {
			return
		}
		const near =
			viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <
			STICK_THRESHOLD
		savedTopRef.current = viewport.scrollTop

		if (returningRef.current) {
			const previousTop = lastReturnTopRef.current
			lastReturnTopRef.current = viewport.scrollTop
			if (near) {
				returningRef.current = false
				stickRef.current = true
				anchorIdRef.current = lastEntryId
				setAtBottom(true)
				setNewCount(0)
			} else if (viewport.scrollTop < previousTop) {
				// 平滑返回途中用户往上滚：立刻按离底处理，下一条消息不能把人拽回底部。
				returningRef.current = false
				stickRef.current = false
				anchorIdRef.current = lastEntryId
				setAtBottom(false)
			}
			return
		}

		const wasAtBottom = stickRef.current
		stickRef.current = near
		setAtBottom(near)
		if (near) {
			anchorIdRef.current = lastEntryId
			setNewCount(0)
		} else if (wasAtBottom || anchorIdRef.current === null) {
			anchorIdRef.current = lastEntryId
		}
	}

	useEffect(() => {
		if (atBottom) {
			anchorIdRef.current = lastEntryId
			setNewCount(0)
			return
		}
		setNewCount(countAfterEntry(entries, anchorIdRef.current))
	}, [atBottom, entries, lastEntryId])

	useEffect(() => {
		if (atBottom || !hasTimeline) {
			countEnteredRef.current = false
			setCountEntering(false)
			return
		}
		if (countEnteredRef.current) {
			setCountEntering(false)
			return
		}
		countEnteredRef.current = true
		setCountEntering(true)
		const timer = window.setTimeout(() => setCountEntering(false), 220)
		return () => window.clearTimeout(timer)
	}, [atBottom, hasTimeline])

	useEffect(() => {
		const viewport = viewportRef.current
		if (!viewport) {
			return
		}
		const onScrollEnd = () => {
			if (!returningRef.current) {
				return
			}
			const near =
				viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <
				STICK_THRESHOLD
			returningRef.current = false
			stickRef.current = near
			anchorIdRef.current = lastEntryId
			setAtBottom(near)
			setNewCount(near ? 0 : countAfterEntry(entries, lastEntryId))
		}
		viewport.addEventListener('scrollend', onScrollEnd)
		return () => viewport.removeEventListener('scrollend', onScrollEnd)
	}, [entries, lastEntryId])

	// 挂载和 Activity 复显时回到原来的位置：贴底的回到底，上翻的回原处。
	// 复显时 Chromium 会把 display:none 期间的 scrollTop 归零，不能指望浏览器自己保留。
	useLayoutEffect(() => {
		const viewport = viewportRef.current
		if (!viewport) {
			return
		}
		viewport.scrollTop = stickRef.current
			? viewport.scrollHeight
			: savedTopRef.current
	}, [])

	// 新消息后跟着底走；用户翻上去时 stickRef 已经置 false，不抢位置。
	useLayoutEffect(() => {
		if (!stickRef.current) {
			return
		}
		const viewport = viewportRef.current
		if (viewport) {
			viewport.scrollTop = viewport.scrollHeight
		}
	}, [entries])

	// 页面在 Activity 里被藏起来再回来时尺寸会从 0 恢复，靠它把位置放回去。
	useEffect(() => {
		const viewport = viewportRef.current
		if (!viewport) {
			return
		}
		const observer = new ResizeObserver(() => {
			if (viewport.offsetParent === null) {
				return
			}
			viewport.scrollTop = stickRef.current
				? viewport.scrollHeight
				: savedTopRef.current
		})
		observer.observe(viewport)
		return () => observer.disconnect()
	}, [])

	return (
		<div className="flex h-full min-h-0 flex-col">
			<div className="relative min-h-0 flex-1">
				<div
					ref={viewportRef}
					onScroll={onScroll}
					className="h-full overflow-y-auto"
					role="log"
					aria-label="消息"
					aria-live="polite"
				>
					{timeline.length > 0 ? (
						<MessageList items={timeline} selfId={selfId} />
					) : state === 'open' ? (
						<Empty className="h-full">
							<EmptyMedia>
								<SignalBand state={state} variant="field" />
							</EmptyMedia>
							<EmptyHeader>
								<EmptyTitle>还没有消息</EmptyTitle>
							</EmptyHeader>
							<EmptyContent>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => composerRef.current?.focus()}
								>
									说第一句
								</Button>
							</EmptyContent>
						</Empty>
					) : null}
				</div>

				{!atBottom && timeline.length > 0 && (
					<Button
						variant="outline"
						size="sm"
						className={cn(
							'absolute right-4 bottom-3 gap-1.5 rounded-full shadow-sm',
							countEntering &&
								'motion-safe:animate-[chat-count-in_180ms_ease-out_both]',
						)}
						aria-label={
							newCount > 0 ? `回到底部，${newCount} 条新消息` : '回到底部'
						}
						onClick={jumpToBottom}
					>
						<span className="tabular-nums">
							{newCount > 0 ? `${newCount} 条新消息` : '回到底部'}
						</span>
						<ArrowDown aria-hidden="true" />
					</Button>
				)}
			</div>

			<Composer
				state={state}
				error={error}
				onSent={scrollToBottom}
				textareaRef={composerRef}
			/>
		</div>
	)
}
