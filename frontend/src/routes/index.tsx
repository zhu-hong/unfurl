import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
			<img src="/favicon.svg" alt="" className="size-14" draggable={false} />
			<div className="flex flex-col items-center gap-2">
				<h1 className="text-2xl font-semibold tracking-tight">Unfurl</h1>
				<p className="max-w-sm text-sm text-muted-foreground">
					从左侧选择工具，或按 ⌘K 搜索。
				</p>
			</div>
		</div>
	)
}
