import { createFileRoute } from '@tanstack/react-router'
import { AppLogo } from '@/components/layout/app-logo'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
	return (
		<div className="flex h-full items-center justify-center p-8">
			{/* 整体上移 32px；位移放在外层，避免和 hover 旋转用的 transform 冲突 */}
			<div className="-translate-y-[32px]">
				<AppLogo className="size-80" spin />
			</div>
		</div>
	)
}
