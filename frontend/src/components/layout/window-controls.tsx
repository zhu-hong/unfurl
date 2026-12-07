import { cn } from 'cn'
import { Copy, Minus, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isWailsWindows } from '@/lib/platform'

type RuntimeWindow = typeof import('@wailsio/runtime')['Window']

async function callWindow(
	action: (api: RuntimeWindow) => Promise<void>,
): Promise<void> {
	try {
		const { Window } = await import('@wailsio/runtime')
		await action(Window)
	} catch (cause) {
		console.error('窗口操作失败', cause)
	}
}

// 窗口按钮是系统 chrome，不跟随界面密度缩放，所以尺寸写死。
const controlClass =
	'flex size-[40px] items-center justify-center text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset'

export function WindowControls() {
	const [maximised, setMaximised] = useState(false)

	useEffect(() => {
		if (!isWailsWindows) {
			return
		}
		let disposed = false
		let offMaximise: (() => void) | undefined
		let offUnMaximise: (() => void) | undefined
		let offRestore: (() => void) | undefined

		void (async () => {
			try {
				const { Events, Window } = await import('@wailsio/runtime')
				if (disposed) {
					return
				}
				const sync = () => {
					void Window.IsMaximised()
						.then((next) => {
							if (!disposed) {
								setMaximised(next)
							}
						})
						.catch((cause) => {
							console.error('读取窗口最大化状态失败', cause)
						})
				}
				const initial = await Window.IsMaximised()
				if (disposed) {
					return
				}
				setMaximised(initial)
				// 按钮触发的最大化/还原走 UnMaximise，拖动标题栏还原走 Restore，
				// 三种来源都同步一次图标状态。
				offMaximise = Events.On('windows:WindowMaximise', sync)
				offUnMaximise = Events.On('windows:WindowUnMaximise', sync)
				offRestore = Events.On('windows:WindowRestore', sync)
			} catch (cause) {
				console.error('订阅窗口状态失败', cause)
			}
		})()

		return () => {
			disposed = true
			offMaximise?.()
			offUnMaximise?.()
			offRestore?.()
		}
	}, [])

	if (!isWailsWindows) {
		return null
	}

	return (
		<div className="flex shrink-0 items-center [--wails-draggable:no-drag] select-none">
			<button
				type="button"
				aria-label="最小化"
				className={controlClass}
				onClick={() => void callWindow((api) => api.Minimise())}
			>
				<Minus className="size-[14px]" />
			</button>
			<button
				type="button"
				aria-label={maximised ? '还原' : '最大化'}
				className={controlClass}
				onClick={() => void callWindow((api) => api.ToggleMaximise())}
			>
				{maximised ? (
					<Copy className="size-[14px]" />
				) : (
					<Square className="size-[14px]" />
				)}
			</button>
			<button
				type="button"
				aria-label="关闭"
				className={cn(
					controlClass,
					'hover:bg-destructive hover:text-destructive-foreground focus-visible:ring-destructive',
				)}
				onClick={() => void callWindow((api) => api.Close())}
			>
				<X className="size-[14px]" />
			</button>
		</div>
	)
}
