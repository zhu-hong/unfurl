import { createFileRoute } from '@tanstack/react-router'
import { AppLogo } from '@/components/layout/app-logo'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
	return (
		// 容器按 size 查询：logo 取可用区域较小边的一部分，旋转外扩也不会撑出滚动条
		<div className="flex h-full items-center justify-center overflow-hidden p-8 [container-type:size]">
			{/* 整体上移 32px；位移放在外层，避免和 hover 旋转用的 transform 冲突 */}
			<div className="-translate-y-[32px]">
				<AppLogo className="size-[min(256px,68cqmin)]" spin />
			</div>
		</div>
	)
}
