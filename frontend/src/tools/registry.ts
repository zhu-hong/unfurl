import {
	ListVideo,
	type LucideIcon,
	MessagesSquare,
	Scissors,
	Touchpad,
	Tv,
} from 'lucide-react'
import { type ComponentType, lazy } from 'react'
import { IPTV_ADMIN_URL } from '@/config/iptv'
import {
	type Capabilities,
	type CapabilityKey,
	capabilityAllows,
} from '@/lib/capabilities'

// Internal tools live in src/tools/<id>/ with their page, API client and
// subcomponents. External tools only carry a URL. The registry holds just what
// the shell needs to list and route them.
type ToolMetadata = {
	id: string
	name: string
	group: string
	icon: LucideIcon
	// 平台专属工具依赖服务端能力；未知或 false 时入口不显示。
	capability?: CapabilityKey
}

export type Tool =
	| (ToolMetadata & {
			type: 'internal'
			// fill 让工具页内容占满剩余高度，自己管滚动；默认仍是整页滚动。
			layout?: 'fill'
			// 去掉工具页顶部的图标和标题，页面自己安排顶部。
			hideHeader?: boolean
			// 默认切走后保活；需要每次进入重新检查的页面设为 false。
			keepAlive?: boolean
			// Loaded on first visit, so the shell does not ship every tool up front.
			component: ComponentType
	  })
	| (ToolMetadata & {
			type: 'external'
			url: string
	  })

export const tools: Tool[] = [
	{
		type: 'internal',
		id: 'chat',
		name: '同频',
		group: '近场',
		icon: MessagesSquare,
		layout: 'fill',
		hideHeader: true,
		component: lazy(() => import('./chat')),
	},
	{
		type: 'internal',
		id: 'trackpad',
		name: '触摸板',
		group: '近场',
		icon: Touchpad,
		capability: 'trackpad',
		layout: 'fill',
		hideHeader: true,
		keepAlive: false,
		component: lazy(() => import('./trackpad')),
	},
	{
		type: 'internal',
		id: 'bf-subscriptions',
		name: '暴风资源订阅',
		group: '暴风资源',
		icon: ListVideo,
		component: lazy(() => import('./bf-subscriptions')),
	},
	{
		type: 'internal',
		id: 'bf-adblock',
		name: '暴风资源去广告',
		group: '暴风资源',
		icon: Scissors,
		component: lazy(() => import('./bf-adblock')),
	},
	{
		type: 'external',
		id: 'iptv',
		name: 'IPTV',
		group: 'IPTV',
		icon: Tv,
		url: IPTV_ADMIN_URL,
	},
]

export function visibleTools(capabilities?: Capabilities): Tool[] {
	return tools.filter((tool) => capabilityAllows(capabilities, tool.capability))
}

export function toolGroupsFor(list: Tool[]): string[] {
	return [...new Set(list.map((tool) => tool.group))]
}

export function getTool(id: string): Tool | undefined {
	return tools.find((tool) => tool.id === id)
}
