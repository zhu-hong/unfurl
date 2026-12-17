import { useNavigate } from '@tanstack/react-router'
import {
	Command,
	CommandDialog,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from '@/components/ui/command'
import { openExternal } from '@/lib/open-external'
import { useCapabilities } from '@/lib/use-capabilities'
import { toolGroupsFor, visibleTools } from '@/tools/registry'

type CommandMenuProps = {
	open: boolean
	onOpenChange: (open: boolean) => void
}

export function CommandMenu({ open, onOpenChange }: CommandMenuProps) {
	const navigate = useNavigate()
	const capabilities = useCapabilities()
	const tools = visibleTools(capabilities)
	const toolGroups = toolGroupsFor(tools)

	return (
		<CommandDialog
			open={open}
			onOpenChange={onOpenChange}
			title="搜索工具"
			description="按名称查找并打开工具"
		>
			<Command>
				<CommandInput placeholder="搜索工具…" />
				<CommandList>
					<CommandEmpty>没有匹配的工具</CommandEmpty>
					{toolGroups.map((group) => (
						<CommandGroup key={group} heading={group}>
							{tools
								.filter((tool) => tool.group === group)
								.map((tool) => {
									const Icon = tool.icon
									return (
										<CommandItem
											key={tool.id}
											value={tool.name}
											onSelect={() => {
												onOpenChange(false)
												// 外链工具在工具页里没有内容，直接交给浏览器打开。
												if (tool.type === 'external') {
													void openExternal(tool.url, tool.name)
													return
												}
												void navigate({
													to: '/tools/$toolId',
													params: { toolId: tool.id },
												})
											}}
										>
											<Icon />
											<span>{tool.name}</span>
										</CommandItem>
									)
								})}
						</CommandGroup>
					))}
				</CommandList>
			</Command>
		</CommandDialog>
	)
}
