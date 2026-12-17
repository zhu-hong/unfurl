export type GestureHandlers = {
	onMove?: (dx: number, dy: number) => void
	onScroll?: (dx: number, dy: number) => void
	onZoom?: (dy: number) => void
	onLeftClick?: () => void
	onRightClick?: () => void
	onDragStart?: () => void
	onDragEnd?: () => void
	onFling?: (vx: number, vy: number) => void
}

type GestureOptions = {
	tapMaxMs?: number
	moveSlop?: number
	doubleTapMs?: number
	doubleTapSlop?: number
	flingMinSpeed?: number
	flingWindowMs?: number
	flingMaxAgeMs?: number
}

type Point = { x: number; y: number }
type Sample = Point & { t: number }

const DEFAULT_OPTIONS: Required<GestureOptions> = {
	tapMaxMs: 400,
	moveSlop: 10,
	doubleTapMs: 350,
	doubleTapSlop: 28,
	flingMinSpeed: 250,
	flingWindowMs: 100,
	flingMaxAgeMs: 80,
}

const MAX_TRAIL = 64
// 两根手指各自至少移动这么多像素后才判断是滚动还是捏合。
const TWO_FINGER_MIN_MOVE = 4
// 两指间距离变化明显大于质心位移时，才认作捏合。
const PINCH_SPREAD_RATIO = 1.5
// 第一根手指开始移动后，另一根超过这个时间仍没动，才按滚动处理。
const ONE_FINGER_SCROLL_GRACE_MS = 80

type TwoFingerMode = 'undecided' | 'scroll' | 'pinch'

function nowMs(): number {
	return globalThis.performance?.now?.() ?? Date.now()
}

/**
 * 不依赖 DOM 的触摸板手势识别。
 * 单指移动；双指按质心滚动或按间距捏合；轻点左右键；
 * 第二下按住滑动拖拽；快速双指松手给出惯性速度。
 */
export class TrackpadGestures {
	private readonly handlers: GestureHandlers
	private readonly options: Required<GestureOptions>
	private pointers = new Map<number, Point>()

	private maxPointers = 0
	private downCount = 0
	private sequenceStart = 0
	private motion = 0
	private motionRevealed = false
	private cancelled = false
	private pendingMoveX = 0
	private pendingMoveY = 0
	private pendingScrollX = 0
	private pendingScrollY = 0
	private pendingZoom = 0
	private lastCentroid: Point | null = null
	private centroidTrail: Sample[] = []
	private twoFingerMode: TwoFingerMode = 'undecided'
	private twoFingerOrigins = new Map<number, Point>()
	private twoFingerStartCentroid: Point | null = null
	private twoFingerStartSpread = 0
	private lastSpread = 0
	private twoFingerFirstMoveAt: number | null = null
	private tapStartX = 0
	private tapStartY = 0
	private secondTap = false
	private dragActive = false
	private lastSingleTapAt = 0
	private lastSingleTapX = 0
	private lastSingleTapY = 0

	constructor(handlers: GestureHandlers = {}, options: GestureOptions = {}) {
		this.handlers = handlers
		this.options = { ...DEFAULT_OPTIONS, ...options }
	}

	isTracking(id: number): boolean {
		return this.pointers.has(id)
	}

	down(id: number, x: number, y: number, now = nowMs()): void {
		if (this.pointers.has(id)) {
			return
		}

		if (this.pointers.size === 0) {
			const startsSecondTap = this.isSecondTapStart(x, y, now)
			this.resetSequence()
			this.sequenceStart = now
			this.tapStartX = x
			this.tapStartY = y
			this.secondTap = startsSecondTap
			this.lastSingleTapAt = 0
		}

		this.pointers.set(id, { x, y })
		this.downCount += 1
		this.maxPointers = Math.max(this.maxPointers, this.pointers.size)

		if (this.pointers.size === 2) {
			if (this.dragActive) {
				this.endDrag()
				this.cancelled = true
			}
			this.secondTap = false
			this.pendingMoveX = 0
			this.pendingMoveY = 0
			this.pendingScrollX = 0
			this.pendingScrollY = 0
			this.pendingZoom = 0
			this.lastCentroid = this.centroid()
			this.twoFingerMode = 'undecided'
			this.twoFingerOrigins.clear()
			for (const [pointerId, point] of this.pointers) {
				this.twoFingerOrigins.set(pointerId, { x: point.x, y: point.y })
			}
			this.twoFingerStartCentroid = this.lastCentroid
			this.twoFingerStartSpread = this.spread()
			this.lastSpread = this.twoFingerStartSpread
			this.twoFingerFirstMoveAt = null
			this.centroidTrail = [
				{
					t: now,
					x: this.lastCentroid.x,
					y: this.lastCentroid.y,
				},
			]
		}
	}

	move(id: number, x: number, y: number, now = nowMs()): void {
		const pointer = this.pointers.get(id)
		if (!pointer) {
			return
		}

		const dx = x - pointer.x
		const dy = y - pointer.y
		if (dx === 0 && dy === 0) {
			return
		}
		pointer.x = x
		pointer.y = y

		this.motion += Math.hypot(dx, dy)
		if (this.cancelled) {
			return
		}

		const wasRevealed = this.motionRevealed
		if (!wasRevealed && this.motion >= this.options.moveSlop) {
			this.motionRevealed = true
		}
		const justRevealed = !wasRevealed && this.motionRevealed

		if (this.maxPointers === 1 && this.pointers.size === 1) {
			this.pendingMoveX += dx
			this.pendingMoveY += dy
			if (justRevealed && this.secondTap && !this.dragActive) {
				this.dragActive = true
				this.handlers.onDragStart?.()
			}
			if (this.motionRevealed) {
				this.emitMove()
			}
			return
		}

		if (this.maxPointers === 2 && this.pointers.size === 2) {
			const next = this.centroid()
			if (this.lastCentroid) {
				if (this.twoFingerMode !== 'pinch') {
					this.pendingScrollX += next.x - this.lastCentroid.x
					this.pendingScrollY += next.y - this.lastCentroid.y
				}
			}
			this.lastCentroid = next
			const spread = this.spread()
			if (this.twoFingerMode !== 'scroll') {
				this.pendingZoom += spread - this.lastSpread
			}
			this.lastSpread = spread
			this.centroidTrail.push({ t: now, x: next.x, y: next.y })
			if (this.centroidTrail.length > MAX_TRAIL) {
				this.centroidTrail.shift()
			}
			if (this.twoFingerMode === 'undecided') {
				this.classifyTwoFinger(now)
			}
			if (this.twoFingerMode === 'scroll' && this.motionRevealed) {
				this.emitScroll()
			} else if (this.twoFingerMode === 'pinch') {
				this.pendingScrollX = 0
				this.pendingScrollY = 0
				if (this.motionRevealed) {
					this.emitZoom()
				}
			}
		}
	}

	up(id: number, now = nowMs()): void {
		if (!this.pointers.delete(id)) {
			return
		}
		if (this.pointers.size === 0) {
			this.finish(now)
		}
	}

	cancel(id: number, now = nowMs()): void {
		if (!this.pointers.delete(id)) {
			return
		}
		this.cancelled = true
		if (this.pointers.size === 0) {
			this.finish(now)
		}
	}

	reset(): void {
		this.endDrag()
		this.resetSequence()
		this.lastSingleTapAt = 0
	}

	private finish(now: number): void {
		const duration = now - this.sequenceStart
		const isTap =
			!this.cancelled &&
			this.maxPointers <= 2 &&
			duration <= this.options.tapMaxMs &&
			this.motion < this.options.moveSlop
		const fling =
			!this.cancelled && this.motionRevealed ? this.flingVelocity(now) : null
		const maxPointers = this.maxPointers
		const downCount = this.downCount
		const wasSecondTap = this.secondTap
		const tapStartX = this.tapStartX
		const tapStartY = this.tapStartY
		const firstSingleTap =
			isTap && maxPointers === 1 && downCount === 1 && !wasSecondTap

		if (isTap && maxPointers === 1 && downCount === 1) {
			this.handlers.onLeftClick?.()
		} else if (isTap && maxPointers === 2 && downCount === 2) {
			this.handlers.onRightClick?.()
		}

		if (this.dragActive) {
			this.endDrag()
		}
		this.resetSequence()

		if (firstSingleTap) {
			this.lastSingleTapAt = now
			this.lastSingleTapX = tapStartX
			this.lastSingleTapY = tapStartY
		}
		if (fling) {
			this.handlers.onFling?.(fling.vx, fling.vy)
		}
	}

	private flingVelocity(now: number): { vx: number; vy: number } | null {
		if (
			this.cancelled ||
			this.maxPointers !== 2 ||
			this.downCount !== 2 ||
			this.twoFingerMode !== 'scroll' ||
			!this.motionRevealed ||
			this.centroidTrail.length < 2
		) {
			return null
		}

		const trail = this.centroidTrail
		const last = trail[trail.length - 1]
		if (now - last.t > this.options.flingMaxAgeMs) {
			return null
		}

		let startIndex = 0
		for (let i = trail.length - 2; i >= 0; i -= 1) {
			if (trail[i].t <= last.t - this.options.flingWindowMs) {
				startIndex = i
				break
			}
		}
		const first = trail[startIndex]
		const dt = (last.t - first.t) / 1000
		if (dt <= 0) {
			return null
		}
		const vx = (last.x - first.x) / dt
		const vy = (last.y - first.y) / dt
		if (Math.hypot(vx, vy) < this.options.flingMinSpeed) {
			return null
		}
		return { vx, vy }
	}

	private isSecondTapStart(x: number, y: number, now: number): boolean {
		if (this.lastSingleTapAt === 0) {
			return false
		}
		const elapsed = now - this.lastSingleTapAt
		return (
			elapsed >= 0 &&
			elapsed <= this.options.doubleTapMs &&
			Math.hypot(x - this.lastSingleTapX, y - this.lastSingleTapY) <=
				this.options.doubleTapSlop
		)
	}

	private centroid(): Point {
		let x = 0
		let y = 0
		for (const pointer of this.pointers.values()) {
			x += pointer.x
			y += pointer.y
		}
		const count = this.pointers.size || 1
		return { x: x / count, y: y / count }
	}

	private spread(): number {
		if (this.pointers.size !== 2) {
			return 0
		}
		const [first, second] = this.pointers.values()
		return Math.hypot(first.x - second.x, first.y - second.y)
	}

	private classifyTwoFinger(now: number): void {
		if (
			this.twoFingerMode !== 'undecided' ||
			!this.motionRevealed ||
			this.pointers.size !== 2 ||
			this.twoFingerOrigins.size !== 2 ||
			this.twoFingerStartCentroid === null
		) {
			return
		}
		if (this.twoFingerFirstMoveAt === null) {
			this.twoFingerFirstMoveAt = now
		}
		let bothMoved = true
		for (const [id, origin] of this.twoFingerOrigins) {
			const pointer = this.pointers.get(id)
			if (
				!pointer ||
				Math.hypot(pointer.x - origin.x, pointer.y - origin.y) <
					TWO_FINGER_MIN_MOVE
			) {
				bothMoved = false
				break
			}
		}
		if (!bothMoved) {
			if (now - this.twoFingerFirstMoveAt >= ONE_FINGER_SCROLL_GRACE_MS) {
				this.twoFingerMode = 'scroll'
				this.pendingZoom = 0
			}
			return
		}
		const origins = [...this.twoFingerOrigins.entries()]
		const first = this.pointers.get(origins[0][0])
		const second = this.pointers.get(origins[1][0])
		if (!first || !second) {
			return
		}
		const firstDeltaX = first.x - origins[0][1].x
		const firstDeltaY = first.y - origins[0][1].y
		const secondDeltaX = second.x - origins[1][1].x
		const secondDeltaY = second.y - origins[1][1].y
		const relativeX = secondDeltaX - firstDeltaX
		const relativeY = secondDeltaY - firstDeltaY
		const relativeLength = Math.hypot(relativeX, relativeY)
		if (relativeLength > 0) {
			const radialFirst =
				(firstDeltaX * relativeX + firstDeltaY * relativeY) / relativeLength
			const radialSecond =
				(secondDeltaX * relativeX + secondDeltaY * relativeY) / relativeLength
			const radialThreshold = TWO_FINGER_MIN_MOVE / 2
			const opposing =
				(radialFirst >= radialThreshold && radialSecond <= -radialThreshold) ||
				(radialFirst <= -radialThreshold && radialSecond >= radialThreshold)
			if (!opposing) {
				this.twoFingerMode = 'scroll'
				this.pendingZoom = 0
				return
			}
		}
		const current = this.centroid()
		const centroidMoved = Math.hypot(
			current.x - this.twoFingerStartCentroid.x,
			current.y - this.twoFingerStartCentroid.y,
		)
		const spreadChanged = Math.abs(this.spread() - this.twoFingerStartSpread)
		if (spreadChanged > centroidMoved * PINCH_SPREAD_RATIO) {
			this.twoFingerMode = 'pinch'
			this.pendingScrollX = 0
			this.pendingScrollY = 0
		} else {
			this.twoFingerMode = 'scroll'
			this.pendingZoom = 0
		}
	}

	private emitMove(): void {
		if (this.pendingMoveX === 0 && this.pendingMoveY === 0) {
			return
		}
		const dx = this.pendingMoveX
		const dy = this.pendingMoveY
		this.pendingMoveX = 0
		this.pendingMoveY = 0
		this.handlers.onMove?.(dx, dy)
	}

	private emitScroll(): void {
		if (this.pendingScrollX === 0 && this.pendingScrollY === 0) {
			return
		}
		const dx = this.pendingScrollX
		const dy = this.pendingScrollY
		this.pendingScrollX = 0
		this.pendingScrollY = 0
		this.handlers.onScroll?.(dx, dy)
	}

	private emitZoom(): void {
		if (this.pendingZoom === 0) {
			return
		}
		const dy = this.pendingZoom
		this.pendingZoom = 0
		this.handlers.onZoom?.(dy)
	}

	private endDrag(): void {
		if (!this.dragActive) {
			return
		}
		this.dragActive = false
		this.handlers.onDragEnd?.()
	}

	private resetSequence(): void {
		this.pointers.clear()
		this.maxPointers = 0
		this.downCount = 0
		this.sequenceStart = 0
		this.motion = 0
		this.motionRevealed = false
		this.cancelled = false
		this.pendingMoveX = 0
		this.pendingMoveY = 0
		this.pendingScrollX = 0
		this.pendingScrollY = 0
		this.pendingZoom = 0
		this.lastCentroid = null
		this.centroidTrail = []
		this.twoFingerMode = 'undecided'
		this.twoFingerOrigins.clear()
		this.twoFingerStartCentroid = null
		this.twoFingerStartSpread = 0
		this.lastSpread = 0
		this.twoFingerFirstMoveAt = null
		this.tapStartX = 0
		this.tapStartY = 0
		this.secondTap = false
		this.dragActive = false
	}
}

type MomentumOptions = {
	decaySeconds?: number
	minSpeed?: number
	maxSpeed?: number
	maxStepSeconds?: number
}

export type MomentumStep = { dx: number; dy: number; active: boolean }

const MOMENTUM_DEFAULTS: Required<MomentumOptions> = {
	decaySeconds: 0.32,
	minSpeed: 35,
	maxSpeed: 5000,
	maxStepSeconds: 0.05,
}

/** 指数衰减的滚动惯性，和手势使用同一套原始位移单位。 */
export class ScrollMomentum {
	private readonly options: Required<MomentumOptions>
	private vx = 0
	private vy = 0
	private active = false

	constructor(options: MomentumOptions = {}) {
		this.options = { ...MOMENTUM_DEFAULTS, ...options }
	}

	start(vx: number, vy: number): boolean {
		if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
			this.stop()
			return false
		}
		const speed = Math.hypot(vx, vy)
		if (speed < this.options.minSpeed) {
			this.stop()
			return false
		}
		const scale =
			speed > this.options.maxSpeed ? this.options.maxSpeed / speed : 1
		this.vx = vx * scale
		this.vy = vy * scale
		this.active = true
		return true
	}

	step(dtSeconds: number): MomentumStep {
		if (!this.active) {
			return { dx: 0, dy: 0, active: false }
		}
		const finite = Number.isFinite(dtSeconds) ? dtSeconds : 0
		const dt = Math.min(Math.max(finite, 0), this.options.maxStepSeconds)
		if (dt === 0) {
			return { dx: 0, dy: 0, active: true }
		}

		const dx = this.vx * dt
		const dy = this.vy * dt
		const decay = Math.exp(-dt / this.options.decaySeconds)
		this.vx *= decay
		this.vy *= decay
		if (Math.hypot(this.vx, this.vy) < this.options.minSpeed) {
			this.stop()
		}
		return { dx, dy, active: this.active }
	}

	stop(): void {
		this.vx = 0
		this.vy = 0
		this.active = false
	}
}
