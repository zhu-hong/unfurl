import { useEffect, useState } from 'react'
import { AboutPopover } from '@/components/settings/about-popover'
import { settingsSections } from '@/components/settings/registry'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useIsMobile } from '@/hooks/use-mobile'

type SettingsDialogProps = {
	open: boolean
	onOpenChange: (open: boolean) => void
	initialSectionId?: string
}

export function SettingsDialog({
	open,
	onOpenChange,
	initialSectionId,
}: SettingsDialogProps) {
	// 每次打开都回到第一个分类，避免上次停在边缘分区
	const [activeId, setActiveId] = useState(settingsSections[0].id)
	const activeSection =
		settingsSections.find((section) => section.id === activeId) ??
		settingsSections[0]
	const ActiveSection = activeSection.component
	const isMobile = useIsMobile()

	useEffect(() => {
		if (open) {
			setActiveId(initialSectionId ?? settingsSections[0].id)
		}
	}, [open, initialSectionId])

	const tabItems = settingsSections.map(({ id, label, icon: Icon }) => (
		<TabsTrigger
			key={id}
			value={id}
			className={isMobile ? undefined : 'h-auto flex-none justify-start'}
		>
			<Icon />
			{label}
		</TabsTrigger>
	))

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="flex h-[480px] max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px]">
				<DialogTitle className="sr-only">设置</DialogTitle>

				{isMobile ? (
					// 小屏没有空间放左侧分类栏，分类改成顶部横向标签，内容占满整宽
					<Tabs
						orientation="horizontal"
						value={activeId}
						onValueChange={setActiveId}
						className="min-h-0 flex-1 gap-0"
					>
						<div className="flex h-11 shrink-0 items-center border-b border-border px-4 text-xs font-medium text-muted-foreground">
							设置
						</div>
						<TabsList className="mx-2 mt-2 w-fit max-w-[calc(100%-1rem)] shrink-0 overflow-x-auto overflow-y-hidden">
							{tabItems}
						</TabsList>
						<TabsContent
							value={activeSection.id}
							className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-2"
						>
							<ActiveSection />
						</TabsContent>
						<div className="flex shrink-0 items-center justify-end px-4 pb-3">
							<AboutPopover />
						</div>
					</Tabs>
				) : (
					<Tabs
						orientation="vertical"
						value={activeId}
						onValueChange={setActiveId}
						className="min-h-0 flex-1 gap-0"
					>
						<aside className="flex w-[152px] shrink-0 flex-col border-r border-border p-2 pt-0">
							<div className="flex h-11 shrink-0 items-center px-1 text-xs font-medium text-muted-foreground">
								设置
							</div>
							<TabsList className="w-full flex-1 justify-start">
								{tabItems}
							</TabsList>
						</aside>

						<div className="flex min-w-0 flex-1 flex-col">
							{/* 与左栏顶部对齐，关闭按钮浮在这一行 */}
							<div className="h-11 shrink-0" />
							<TabsContent
								value={activeSection.id}
								className="min-h-0 flex-1 overflow-y-auto px-5 pb-5"
							>
								<ActiveSection />
							</TabsContent>
							<div className="flex shrink-0 items-center justify-end px-5 pb-3">
								<AboutPopover />
							</div>
						</div>
					</Tabs>
				)}
			</DialogContent>
		</Dialog>
	)
}
