import type { ReactNode } from 'react'

type SettingsGroupProps = {
	title: string
	description?: string
	children: ReactNode
}

/**
 * 设置分区内部的分组容器，统一标题、说明与内容的间距。
 * 新增设置项时用它包一层，不要各自排版。
 */
export function SettingsGroup({
	title,
	description,
	children,
}: SettingsGroupProps) {
	return (
		<section className="space-y-2">
			<div className="space-y-1">
				<h3 className="text-sm font-medium">{title}</h3>
				{description && (
					<p className="text-xs text-muted-foreground">{description}</p>
				)}
			</div>
			{children}
		</section>
	)
}
