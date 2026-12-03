import { Braces, Clock, KeyRound, type LucideIcon } from 'lucide-react'

export type Tool = {
	id: string
	name: string
	description: string
	group: string
	icon: LucideIcon
}

// Placeholder entries so the shell has something to render. Replace with real tools.
export const tools: Tool[] = [
	{
		id: 'json',
		name: 'JSON 格式化',
		description: '格式化、压缩和校验 JSON',
		group: '转换',
		icon: Braces,
	},
	{
		id: 'base64',
		name: 'Base64 编解码',
		description: '文本与 Base64 互转',
		group: '编码',
		icon: KeyRound,
	},
	{
		id: 'timestamp',
		name: '时间戳转换',
		description: 'Unix 时间戳与日期互转',
		group: '系统',
		icon: Clock,
	},
]

export const toolGroups = [...new Set(tools.map((tool) => tool.group))]

export function getTool(id: string): Tool | undefined {
	return tools.find((tool) => tool.id === id)
}
