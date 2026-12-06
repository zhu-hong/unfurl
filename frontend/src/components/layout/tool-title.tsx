import { cn } from 'cn'
import { useEffect, useState } from 'react'

// 工具标题轮换：旧的向上滑出，新的从下方滑入，类似 Word Rotate 的垂直切换
const OUT_MS = 400

export function ToolTitle({
	text,
	className,
}: {
	text: string
	className?: string
}) {
	const [shown, setShown] = useState(text)
	const [leaving, setLeaving] = useState<string | null>(null)

	useEffect(() => {
		if (text === shown) {
			return
		}
		setLeaving(shown)
		setShown(text)
	}, [text, shown])

	// 单独一个 effect 管旧标题的清理，避免被切换 effect 的清理连带取消
	useEffect(() => {
		if (leaving === null) {
			return
		}
		const timer = setTimeout(() => setLeaving(null), OUT_MS)
		return () => clearTimeout(timer)
	}, [leaving])

	return (
		<span
			className={cn(
				'relative inline-flex h-5 min-w-0 items-center overflow-hidden',
				className,
			)}
		>
			{leaving !== null && (
				<span
					key={`leave-${leaving}`}
					aria-hidden
					className="absolute inset-y-0 left-0 animate-[title-out_400ms_cubic-bezier(0.4,0,1,1)_both] whitespace-nowrap motion-reduce:animate-none"
				>
					{leaving}
				</span>
			)}
			<span
				key={`enter-${shown}`}
				className="animate-[title-in_400ms_cubic-bezier(0.22,1,0.36,1)_both] truncate motion-reduce:animate-none"
			>
				{shown}
			</span>
		</span>
	)
}
