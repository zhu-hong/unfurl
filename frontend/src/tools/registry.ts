import { type LucideIcon, Scissors } from 'lucide-react'
import { type ComponentType, lazy } from 'react'

// One tool is one directory under src/tools/<id>: the page, its API client and
// its subcomponents live together. The registry only carries what the shell
// needs to list and route the tool.
export type Tool = {
	id: string
	name: string
	description: string
	group: string
	icon: LucideIcon
	// Loaded on first visit, so the shell does not ship every tool up front.
	component: ComponentType
}

export const tools: Tool[] = [
	{
		id: 'hls-clean',
		name: '视频去广告',
		description: '过滤 m3u8 里的插播广告分片，交给 IINA 播放',
		group: '媒体',
		icon: Scissors,
		component: lazy(() => import('./hls-clean')),
	},
]

export const toolGroups = [...new Set(tools.map((tool) => tool.group))]

export function getTool(id: string): Tool | undefined {
	return tools.find((tool) => tool.id === id)
}
