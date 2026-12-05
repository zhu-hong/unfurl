import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
			<img src="/favicon.svg" alt="" className="size-14" draggable={false} />
		</div>
	)
}
