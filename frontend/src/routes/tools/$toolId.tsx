import { createFileRoute, Link } from '@tanstack/react-router'
import { cn } from 'cn'
import {
	Activity,
	Suspense,
	type UIEvent,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { buttonVariants } from '@/components/ui/button'
import { getTool, type Tool } from '@/tools/registry'

export const Route = createFileRoute('/tools/$toolId')({ component: ToolPage })

// 工具页默认做常驻切换：访问过的页面留在页面栈里，切走时由 Activity 藏起来
// 而不是卸载。keepAlive 为 false 的工具切走时不渲染，回来时重新挂载并检查状态。
function ToolPage() {
	const { toolId } = Route.useParams()
	const [visited, setVisited] = useState<string[]>(() => {
		const initialTool = getTool(toolId)
		return initialTool?.type === 'internal' ? [toolId] : []
	})
	const tool = getTool(toolId)

	// 在渲染阶段补栈，避免新页面先空白一帧。
	if (tool?.type === 'internal' && !visited.includes(toolId)) {
		setVisited([...visited, toolId])
	}

	if (!tool || tool.type === 'external') {
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 p-8">
				<p className="text-sm text-muted-foreground">工具不存在</p>
				<Link to="/" className={buttonVariants({ variant: 'outline' })}>
					返回首页
				</Link>
			</div>
		)
	}

	return (
		<>
			{visited.map((id) => {
				const item = getTool(id)
				if (!item || item.type !== 'internal') {
					return null
				}
				if (item.keepAlive === false && id !== toolId) {
					return null
				}
				return (
					<Activity key={id} mode={id === toolId ? 'visible' : 'hidden'}>
						<ToolView tool={item} active={id === toolId} />
					</Activity>
				)
			})}
		</>
	)
}

type ToolViewProps = {
	tool: Extract<Tool, { type: 'internal' }>
	active: boolean
}

function ToolView({ tool, active }: ToolViewProps) {
	const Icon = tool.icon
	const Content = tool.component
	const fill = tool.layout === 'fill'

	const scrollerRef = useRef<HTMLDivElement>(null)
	const savedScrollTop = useRef(0)

	// Activity 用 display:none 藏页面，布局盒消失后滚动位置不一定还在，
	// 回到页面时按记录补一次。
	useLayoutEffect(() => {
		if (!active) {
			return
		}
		const scroller = scrollerRef.current
		if (scroller) {
			scroller.scrollTop = savedScrollTop.current
		}
	}, [active])

	const onScroll = (event: UIEvent<HTMLDivElement>) => {
		const scroller = event.currentTarget
		// 藏起来时布局盒没了，offsetParent 为 null，这时读到的归零值不算数。
		if (scroller.offsetParent === null) {
			return
		}
		savedScrollTop.current = scroller.scrollTop
	}

	return (
		<div
			ref={scrollerRef}
			className={cn('h-full', fill ? 'overflow-hidden' : 'overflow-auto')}
			onScroll={fill ? undefined : onScroll}
		>
			{fill ? (
				// 全屏工具页统一由外层留四边内边距，内容页自行管理内部滚动和间距。
				<div className="mx-auto flex h-full max-w-2xl flex-col p-2">
					{!tool.hideHeader && (
						<div className="flex items-center gap-3 pb-4">
							<div className="flex size-9 items-center justify-center rounded-lg bg-muted">
								<Icon className="size-4" />
							</div>
							<h1 className="text-lg font-semibold">{tool.name}</h1>
						</div>
					)}
					<div className="min-h-0 flex-1">
						<Suspense
							fallback={
								<div className="flex h-full items-center justify-center text-sm text-muted-foreground">
									加载中…
								</div>
							}
						>
							<Content />
						</Suspense>
					</div>
				</div>
			) : (
				<div className="mx-auto flex max-w-2xl flex-col gap-4 p-8">
					<div className="flex items-center gap-3">
						<div className="flex size-9 items-center justify-center rounded-lg bg-muted">
							<Icon className="size-4" />
						</div>
						<h1 className="text-lg font-semibold">{tool.name}</h1>
					</div>
					<Suspense
						fallback={<p className="text-sm text-muted-foreground">加载中…</p>}
					>
						<Content />
					</Suspense>
				</div>
			)}
		</div>
	)
}
