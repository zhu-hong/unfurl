import { ArrowDown, MessagesSquare } from 'lucide-react'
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
import { buildTimeline } from './messages'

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
	const [atBottom, setAtBottom] = useState(true)
	const composerRef = useRef<HTMLTextAreaElement>(null)

	const scrollToBottom = useCallback(() => {
		const viewport = viewportRef.current
		if (!viewport) {
			return
		}
		viewport.scrollTop = viewport.scrollHeight
		stickRef.current = true
		setAtBottom(true)
	}, [])

	const onScroll = () => {
		const viewport = viewportRef.current
		// 藏起来时布局盒没了，这时读到的归零值不算数。
		if (!viewport || viewport.offsetParent === null) {
			return
		}
		const near =
			viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <
			STICK_THRESHOLD
		stickRef.current = near
		savedTopRef.current = viewport.scrollTop
		setAtBottom(near)
	}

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
							<EmptyMedia variant="icon">
								<MessagesSquare />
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
						size="icon-sm"
						className="absolute right-8 bottom-3 rounded-full shadow-sm"
						aria-label="回到底部"
						onClick={scrollToBottom}
					>
						<ArrowDown />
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
