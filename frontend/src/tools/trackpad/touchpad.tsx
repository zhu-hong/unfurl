import { cn } from 'cn'
import {
	CircleAlert,
	Keyboard,
	Loader2,
	Maximize2,
	Minimize2,
	MonitorSmartphone,
	Settings2,
} from 'lucide-react'
import {
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { Button } from '@/components/ui/button'
import { isWails } from '@/lib/platform'
import { checkTrackpadPermission, trackpadWebSocketURL } from './api'
import type { TrackpadConnection } from './connection'
import {
	type GestureHandlers,
	ScrollMomentum,
	TrackpadGestures,
} from './gestures'
import GlowCursor from './glow-cursor'
import { KeyboardSheet } from './keyboard-sheet'
import {
	loadTrackpadSettings,
	normalizeTrackpadSettings,
	saveTrackpadSettings,
	type TrackpadSettings,
} from './settings'
import { SettingsSheet } from './settings-sheet'
import { useTouchpadFullscreen } from './use-fullscreen'
import { useGlowPalette } from './use-glow-palette'
import { useTrackpadConnection } from './use-trackpad-connection'

type TouchpadProps = {
	onPermissionLost: () => void
	onUnsupported: () => void
}

type PendingInput = {
	moveX: number
	moveY: number
	scrollX: number
	scrollY: number
	zoomY: number
}

// 捏合两指间距的像素变化换算成系统滚动缩放的增量。
const ZOOM_GAIN = 0.5

function roundDelta(value: number): number {
	return Math.round(value * 1000) / 1000
}

export function Touchpad({ onPermissionLost, onUnsupported }: TouchpadProps) {
	const { connection, snapshot, awakeVersion } = useTrackpadConnection(
		trackpadWebSocketURL(),
	)
	const [settings, setSettings] = useState<TrackpadSettings>(() =>
		loadTrackpadSettings(),
	)
	const [settingsOpen, setSettingsOpen] = useState(false)
	const [keyboardOpen, setKeyboardOpen] = useState(false)
	const [rechecking, setRechecking] = useState(false)
	const [recheckError, setRecheckError] = useState<string>()
	const { fullscreen, toggleFullscreen } = useTouchpadFullscreen()
	const glowPalette = useGlowPalette()

	const padRef = useRef<HTMLDivElement>(null)
	const connectionRef = useRef<TrackpadConnection | null>(null)
	const settingsRef = useRef(settings)
	const handlersRef = useRef<GestureHandlers>({})
	const gesturesRef = useRef<TrackpadGestures | null>(null)
	const momentumRef = useRef<ScrollMomentum | null>(null)
	const padPointersRef = useRef(new Set<number>())
	const suppressSequenceRef = useRef(false)
	const dragHeldRef = useRef(false)
	const pendingRef = useRef<PendingInput>({
		moveX: 0,
		moveY: 0,
		scrollX: 0,
		scrollY: 0,
		zoomY: 0,
	})
	const frameRef = useRef<number | null>(null)
	const inertiaFrameRef = useRef<number | null>(null)
	const inertiaLastRef = useRef(0)

	if (gesturesRef.current === null) {
		gesturesRef.current = new TrackpadGestures({
			onMove: (dx, dy) => handlersRef.current.onMove?.(dx, dy),
			onScroll: (dx, dy) => handlersRef.current.onScroll?.(dx, dy),
			onZoom: (dy) => handlersRef.current.onZoom?.(dy),
			onLeftClick: () => handlersRef.current.onLeftClick?.(),
			onRightClick: () => handlersRef.current.onRightClick?.(),
			onDragStart: () => handlersRef.current.onDragStart?.(),
			onDragEnd: () => handlersRef.current.onDragEnd?.(),
			onFling: (vx, vy) => handlersRef.current.onFling?.(vx, vy),
		})
	}
	if (momentumRef.current === null) {
		momentumRef.current = new ScrollMomentum()
	}

	const isOnline = () => connectionRef.current?.snapshot().state === 'open'

	const flushPending = () => {
		const pending = pendingRef.current
		const moveX = pending.moveX
		const moveY = pending.moveY
		const scrollX = pending.scrollX
		const scrollY = pending.scrollY
		const zoomY = pending.zoomY
		pending.moveX = 0
		pending.moveY = 0
		pending.scrollX = 0
		pending.scrollY = 0
		pending.zoomY = 0

		const conn = connectionRef.current
		if (!conn || conn.snapshot().state !== 'open') {
			return
		}
		const dx = roundDelta(moveX)
		const dy = roundDelta(moveY)
		if (dx !== 0 || dy !== 0) {
			conn.send({ type: 'move', dx, dy })
		}
		const scrollDX = roundDelta(scrollX)
		const scrollDY = roundDelta(scrollY)
		if (scrollDX !== 0 || scrollDY !== 0) {
			conn.send({ type: 'scroll', dx: scrollDX, dy: scrollDY })
		}
		const zoomDY = roundDelta(zoomY)
		if (zoomDY !== 0) {
			conn.send({ type: 'zoom', dy: zoomDY })
		}
	}

	const scheduleFlush = () => {
		if (frameRef.current !== null) {
			return
		}
		frameRef.current = window.requestAnimationFrame(() => {
			frameRef.current = null
			flushPending()
		})
	}

	const clearPending = () => {
		if (frameRef.current !== null) {
			window.cancelAnimationFrame(frameRef.current)
			frameRef.current = null
		}
		const pending = pendingRef.current
		pending.moveX = 0
		pending.moveY = 0
		pending.scrollX = 0
		pending.scrollY = 0
		pending.zoomY = 0
	}

	const flushNow = () => {
		if (frameRef.current !== null) {
			window.cancelAnimationFrame(frameRef.current)
			frameRef.current = null
		}
		flushPending()
	}

	const addMove = (dx: number, dy: number) => {
		if (!isOnline()) {
			return
		}
		const sensitivity = settingsRef.current.sensitivity
		pendingRef.current.moveX += dx * sensitivity
		pendingRef.current.moveY += dy * sensitivity
		scheduleFlush()
	}

	const addScroll = (dx: number, dy: number) => {
		if (!isOnline()) {
			return
		}
		const { sensitivity, invertScroll } = settingsRef.current
		const direction = invertScroll ? -1 : 1
		pendingRef.current.scrollX += dx * sensitivity * direction
		pendingRef.current.scrollY += dy * sensitivity * direction
		scheduleFlush()
	}

	const addZoom = (dy: number) => {
		if (!isOnline()) {
			return
		}
		pendingRef.current.zoomY += dy * ZOOM_GAIN
		scheduleFlush()
	}

	const sendClick = (button: 'left' | 'right') => {
		const conn = connectionRef.current
		if (!conn || conn.snapshot().state !== 'open') {
			return
		}
		flushNow()
		conn.send({ type: 'click', button })
	}

	const startGestureDrag = () => {
		if (!isOnline() || dragHeldRef.current) {
			return
		}
		const conn = connectionRef.current
		if (!conn) {
			return
		}
		flushNow()
		if (!conn.send({ type: 'down', button: 'left' })) {
			return
		}
		dragHeldRef.current = true
	}

	const endGestureDrag = () => {
		if (!dragHeldRef.current) {
			return
		}
		const conn = connectionRef.current
		if (conn && conn.snapshot().state === 'open') {
			flushNow()
			conn.send({ type: 'up', button: 'left' })
		}
		dragHeldRef.current = false
	}

	const stopInertia = () => {
		if (inertiaFrameRef.current !== null) {
			window.cancelAnimationFrame(inertiaFrameRef.current)
			inertiaFrameRef.current = null
		}
		momentumRef.current?.stop()
	}

	const stepInertia = (now: number) => {
		inertiaFrameRef.current = null
		const momentum = momentumRef.current
		if (!momentum) {
			return
		}
		if (!isOnline()) {
			stopInertia()
			return
		}
		const elapsed = (now - inertiaLastRef.current) / 1000
		if (!Number.isFinite(elapsed) || elapsed > 0.2) {
			stopInertia()
			return
		}
		if (elapsed <= 0) {
			inertiaFrameRef.current = window.requestAnimationFrame(stepInertia)
			return
		}
		inertiaLastRef.current = now
		const delta = momentum.step(elapsed)
		if (delta.dx !== 0 || delta.dy !== 0) {
			addScroll(delta.dx, delta.dy)
			flushNow()
		}
		if (delta.active && isOnline()) {
			inertiaFrameRef.current = window.requestAnimationFrame(stepInertia)
		} else {
			stopInertia()
		}
	}

	const startInertia = (vx: number, vy: number) => {
		if (!settingsRef.current.inertiaEnabled || !isOnline()) {
			return
		}
		const momentum = momentumRef.current
		if (!momentum) {
			return
		}
		stopInertia()
		if (!momentum.start(vx, vy)) {
			return
		}
		flushNow()
		inertiaLastRef.current = performance.now()
		inertiaFrameRef.current = window.requestAnimationFrame(stepInertia)
	}

	const resetInput = () => {
		stopInertia()
		gesturesRef.current?.reset()
		if (dragHeldRef.current) {
			endGestureDrag()
		}
		padPointersRef.current.clear()
		suppressSequenceRef.current = false
		clearPending()
	}

	const updateSettings = (next: TrackpadSettings) => {
		stopInertia()
		const normalized = normalizeTrackpadSettings(next)
		settingsRef.current = normalized
		setSettings(normalized)
		saveTrackpadSettings(normalized)
	}

	const finishPadPointer = (
		event: ReactPointerEvent<HTMLDivElement>,
		cancelled: boolean,
	) => {
		const id = event.pointerId
		if (!padPointersRef.current.delete(id)) {
			return
		}
		if (!suppressSequenceRef.current && gesturesRef.current?.isTracking(id)) {
			if (cancelled) {
				gesturesRef.current.cancel(id)
			} else {
				gesturesRef.current.up(id)
			}
		}
		if (padPointersRef.current.size === 0) {
			suppressSequenceRef.current = false
		}
	}

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (keyboardOpen || settingsOpen || !isOnline()) {
			return
		}
		if (event.pointerType === 'mouse' && event.button !== 0) {
			return
		}
		event.preventDefault()
		padPointersRef.current.add(event.pointerId)
		try {
			event.currentTarget.setPointerCapture(event.pointerId)
		} catch (cause) {
			console.warn('触摸板无法捕获指针', cause)
		}
		if (inertiaFrameRef.current !== null) {
			stopInertia()
			suppressSequenceRef.current = true
		}
		if (suppressSequenceRef.current) {
			return
		}
		gesturesRef.current?.down(event.pointerId, event.clientX, event.clientY)
	}

	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (
			!padPointersRef.current.has(event.pointerId) ||
			suppressSequenceRef.current ||
			!isOnline()
		) {
			return
		}
		gesturesRef.current?.move(event.pointerId, event.clientX, event.clientY)
	}

	const recheck = async () => {
		if (rechecking) {
			return
		}
		setRechecking(true)
		setRecheckError(undefined)
		try {
			const status = await checkTrackpadPermission()
			if (!status.supported) {
				onUnsupported()
				return
			}
			if (!status.trusted) {
				onPermissionLost()
				return
			}
			if (!status.running) {
				setRecheckError('控制服务没有启动')
				return
			}
			connection?.reconnect()
		} catch (cause) {
			console.error('重新检查触摸板权限失败', cause)
			setRecheckError(cause instanceof Error ? cause.message : '检查权限失败')
		} finally {
			setRechecking(false)
		}
	}

	useLayoutEffect(() => {
		connectionRef.current = connection
	}, [connection])

	useLayoutEffect(() => {
		settingsRef.current = settings
	}, [settings])

	useLayoutEffect(() => {
		handlersRef.current = {
			onMove: addMove,
			onScroll: addScroll,
			onZoom: addZoom,
			onLeftClick: () => sendClick('left'),
			onRightClick: () => sendClick('right'),
			onDragStart: startGestureDrag,
			onDragEnd: endGestureDrag,
			onFling: startInertia,
		}
	})

	useEffect(() => {
		if (awakeVersion > 0) {
			resetInput()
		}
	}, [awakeVersion])

	useEffect(() => {
		if (snapshot.state !== 'open') {
			resetInput()
		}
		if (snapshot.state === 'closed' || snapshot.state === 'controlled') {
			setKeyboardOpen(false)
		}
	}, [snapshot.state])

	useEffect(() => {
		resetInput()
	}, [fullscreen])

	useEffect(() => {
		const handleBlur = () => resetInput()
		const handleVisibility = () => {
			if (document.hidden) {
				resetInput()
			}
		}
		const handlePageHide = () => resetInput()
		window.addEventListener('blur', handleBlur)
		document.addEventListener('visibilitychange', handleVisibility)
		window.addEventListener('pagehide', handlePageHide)
		return () => {
			window.removeEventListener('blur', handleBlur)
			document.removeEventListener('visibilitychange', handleVisibility)
			window.removeEventListener('pagehide', handlePageHide)
		}
	}, [])

	useEffect(() => {
		return () => {
			stopInertia()
			if (frameRef.current !== null) {
				window.cancelAnimationFrame(frameRef.current)
			}
			gesturesRef.current?.reset()
			padPointersRef.current.clear()
		}
	}, [])

	useEffect(() => {
		const pad = padRef.current
		if (!pad) {
			return
		}
		const prevent = (event: Event) => event.preventDefault()
		pad.addEventListener('gesturestart', prevent, { passive: false })
		pad.addEventListener('gesturechange', prevent, { passive: false })
		return () => {
			pad.removeEventListener('gesturestart', prevent)
			pad.removeEventListener('gesturechange', prevent)
		}
	}, [])

	const statusLabel =
		snapshot.state === 'open'
			? '已连接'
			: snapshot.state === 'connecting'
				? '连接中'
				: snapshot.state === 'reconnecting'
					? '重连中'
					: snapshot.state === 'controlled'
						? '被其他设备控制'
						: '已断开'
	const statusDot =
		snapshot.state === 'open'
			? 'bg-status-online'
			: snapshot.state === 'closed'
				? 'bg-destructive'
				: snapshot.state === 'reconnecting' || snapshot.state === 'controlled'
					? 'bg-status-warning'
					: 'bg-muted-foreground'
	const errorCode = snapshot.error?.code
	const needsPermissionCheck =
		errorCode === 'trackpad_permission_required' ||
		errorCode === 'trackpad_input_failed'

	return (
		<div
			className={cn(
				'h-full min-h-0',
				fullscreen ? 'fixed inset-0 z-40 bg-background p-2' : 'relative',
			)}
		>
			<div className="relative h-full min-h-0">
				<div
					ref={padRef}
					data-slot="trackpad-pad"
					role="group"
					aria-label="触控区域"
					className="relative isolate h-full w-full touch-none overflow-hidden overscroll-contain rounded-xl border border-border bg-muted/30 select-none"
					onPointerDown={onPointerDown}
					onPointerMove={onPointerMove}
					onPointerUp={(event) => finishPadPointer(event, false)}
					onPointerCancel={(event) => finishPadPointer(event, true)}
					onLostPointerCapture={(event) => finishPadPointer(event, true)}
					onContextMenu={(event) => event.preventDefault()}
				>
					{snapshot.state === 'open' && (
						<div
							className="pointer-events-none absolute inset-0 z-0"
							aria-hidden="true"
						>
							<GlowCursor
								className="pointer-events-none"
								color={glowPalette.color}
								theme={glowPalette.theme}
								quality={isWails ? 'high' : 'medium'}
							/>
						</div>
					)}
				</div>
				{snapshot.state !== 'open' && (
					<div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-background/80 p-6 text-center backdrop-blur-sm">
						{snapshot.state === 'controlled' ? (
							<>
								<MonitorSmartphone className="size-6 text-muted-foreground" />
								<div className="space-y-1">
									<p role="alert" className="text-sm font-medium">
										触摸板正在被其他设备控制
									</p>
									<p className="text-xs text-muted-foreground">
										接管后，对方的控制会立即断开。
									</p>
								</div>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => connection?.takeover()}
								>
									接管控制
								</Button>
							</>
						) : snapshot.state === 'closed' ? (
							<>
								<CircleAlert className="size-6 text-destructive" />
								<p role="alert" className="text-sm text-destructive">
									{snapshot.error?.message ?? '连接已断开'}
								</p>
								{recheckError && (
									<p role="alert" className="text-xs text-destructive">
										{recheckError}
									</p>
								)}
								{errorCode === 'trackpad_replaced' ? (
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => connection?.takeover()}
									>
										重新接管
									</Button>
								) : needsPermissionCheck ? (
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={rechecking}
										onClick={() => void recheck()}
									>
										{rechecking ? '检查中…' : '重新检查'}
									</Button>
								) : (
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => connection?.reconnect()}
									>
										重新连接
									</Button>
								)}
							</>
						) : (
							<>
								<Loader2 className="size-5 animate-spin motion-reduce:animate-none" />
								<p className="text-sm text-muted-foreground">
									{snapshot.state === 'reconnecting' ? '重连中…' : '连接中…'}
								</p>
							</>
						)}
					</div>
				)}
				<div className="pointer-events-none absolute inset-x-2 top-2 z-10 flex items-center justify-between gap-2">
					<div className="flex min-w-0 items-center gap-1.5 text-xs">
						<span
							className={cn('size-2 rounded-full', statusDot)}
							aria-hidden="true"
						/>
						<span className="truncate text-muted-foreground">
							控制服务：{statusLabel}
						</span>
					</div>
					<div className="pointer-events-auto flex items-center gap-1">
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label="键盘输入"
							disabled={snapshot.state !== 'open'}
							onClick={() => {
								if (!isOnline()) {
									return
								}
								resetInput()
								setSettingsOpen(false)
								setKeyboardOpen(true)
							}}
						>
							<Keyboard data-icon="inline-start" />
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label="触摸板设置"
							onClick={() => {
								resetInput()
								setKeyboardOpen(false)
								setSettingsOpen(true)
							}}
						>
							<Settings2 data-icon="inline-start" />
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label={fullscreen ? '退出全屏' : '全屏'}
							onClick={() => {
								resetInput()
								toggleFullscreen()
							}}
						>
							{fullscreen ? (
								<Minimize2 data-icon="inline-start" />
							) : (
								<Maximize2 data-icon="inline-start" />
							)}
						</Button>
					</div>
				</div>
			</div>

			<SettingsSheet
				open={settingsOpen}
				onOpenChange={setSettingsOpen}
				settings={settings}
				onChange={updateSettings}
			/>
			<KeyboardSheet
				open={keyboardOpen}
				onOpenChange={setKeyboardOpen}
				connection={connection}
				snapshot={snapshot}
			/>
		</div>
	)
}
