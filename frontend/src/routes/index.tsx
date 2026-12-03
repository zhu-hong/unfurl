import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
			<h1 className="text-2xl font-semibold tracking-tight">Unfurl</h1>
			<p className="max-w-sm text-sm text-muted-foreground">
				从左侧选择工具，或按 ⌘K 搜索。
			</p>
		</div>
	)
}
