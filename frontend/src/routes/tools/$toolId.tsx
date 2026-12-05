import { createFileRoute, Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { getTool } from '@/tools/registry'

export const Route = createFileRoute('/tools/$toolId')({ component: ToolPage })

function ToolPage() {
	const { toolId } = Route.useParams()
	const tool = getTool(toolId)

	if (!tool) {
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 p-8">
				<p className="text-sm text-muted-foreground">工具不存在</p>
				<Button variant="outline" render={<Link to="/" />}>
					返回首页
				</Button>
			</div>
		)
	}

	const Icon = tool.icon
	const ToolContent = tool.component

	return (
		<div className="mx-auto flex max-w-2xl flex-col gap-4 p-8">
			<div className="flex items-center gap-3">
				<div className="flex size-9 items-center justify-center rounded-lg bg-muted">
					<Icon className="size-4" />
				</div>
				<div>
					<h1 className="text-lg font-semibold">{tool.name}</h1>
					<p className="text-sm text-muted-foreground">{tool.description}</p>
				</div>
			</div>
			{ToolContent ? (
				<ToolContent />
			) : (
				<div className="rounded-xl border border-dashed border-border p-8 text-sm text-muted-foreground">
					工具内容待实现
				</div>
			)}
		</div>
	)
}
