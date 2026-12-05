import { ListVideo, type LucideIcon, Scissors } from 'lucide-react'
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
		id: 'fengbao',
		name: '暴风资源去广告',
		description: '移除暴风资源点播流里插播的广告分片，交给 IINA 播放',
		group: 'IPTV',
		icon: Scissors,
		component: lazy(() => import('./fengbao')),
	},
	{
		id: 'fengbao-subscriptions',
		name: '暴风资源订阅',
		description: '订阅暴风资源详情页，更新集数并下载去广告的 m3u',
		group: 'IPTV',
		icon: ListVideo,
		component: lazy(() => import('./fengbao-subscriptions')),
	},
]

export const toolGroups = [...new Set(tools.map((tool) => tool.group))]

export function getTool(id: string): Tool | undefined {
	return tools.find((tool) => tool.id === id)
}
