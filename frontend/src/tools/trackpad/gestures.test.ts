import { describe, expect, it } from 'vitest'
import { ScrollMomentum, TrackpadGestures } from './gestures'

function fixture() {
	const calls = {
		moves: [] as [number, number][],
		scrolls: [] as [number, number][],
		zooms: [] as number[],
		leftClicks: 0,
		rightClicks: 0,
		dragStarts: 0,
		dragEnds: 0,
		flings: [] as [number, number][],
	}
	const gestures = new TrackpadGestures({
		onMove: (dx, dy) => calls.moves.push([dx, dy]),
		onScroll: (dx, dy) => calls.scrolls.push([dx, dy]),
		onZoom: (dy) => calls.zooms.push(dy),
		onLeftClick: () => {
			calls.leftClicks += 1
		},
		onRightClick: () => {
			calls.rightClicks += 1
		},
		onDragStart: () => {
			calls.dragStarts += 1
		},
		onDragEnd: () => {
			calls.dragEnds += 1
		},
		onFling: (vx, vy) => calls.flings.push([vx, vy]),
	})
	return { calls, gestures }
}

describe('TrackpadGestures', () => {
	it('单指移动在越过阈值后按位移累计发送', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.move(1, 104, 100, 10)
		gestures.move(1, 110, 100, 20)
		gestures.up(1, 30)

		expect(calls.moves).toEqual([[10, 0]])
		expect(calls.leftClicks).toBe(0)
	})

	it('单指轻点是左键', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 10, 10, 0)
		gestures.move(1, 15, 10, 50)
		gestures.up(1, 100)

		expect(calls.leftClicks).toBe(1)
		expect(calls.moves).toEqual([])
	})

	it('双指轻点是右键', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 10, 10, 0)
		gestures.down(2, 30, 10, 10)
		gestures.up(1, 100)
		gestures.up(2, 120)

		expect(calls.rightClicks).toBe(1)
		expect(calls.leftClicks).toBe(0)
	})

	it('快速点两下后按住滑动进入拖拽', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 50, 50, 0)
		gestures.up(1, 80)
		gestures.down(1, 52, 50, 200)
		gestures.move(1, 72, 50, 220)
		gestures.up(1, 250)

		expect(calls.leftClicks).toBe(1)
		expect(calls.dragStarts).toBe(1)
		expect(calls.dragEnds).toBe(1)
		expect(calls.moves).toEqual([[20, 0]])
	})

	it('拖拽中加第二指结束拖拽并忽略了后续输入', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 50, 50, 0)
		gestures.up(1, 80)
		gestures.down(1, 50, 50, 200)
		gestures.move(1, 70, 50, 210)
		gestures.down(2, 120, 100, 215)
		gestures.up(1, 220)
		gestures.up(2, 230)

		expect(calls.dragStarts).toBe(1)
		expect(calls.dragEnds).toBe(1)
		expect(calls.scrolls).toEqual([])
		expect(calls.leftClicks).toBe(1)
	})

	it('双指移动按质心发送滚动', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 120, 100, 10)
		gestures.move(2, 220, 100, 20)
		gestures.up(1, 30)
		gestures.up(2, 30)

		expect(calls.scrolls).toEqual([[20, 0]])
		expect(calls.zooms).toEqual([])
		expect(calls.leftClicks).toBe(0)
		expect(calls.rightClicks).toBe(0)
	})

	it('双指张开按两指间距变化上报放大', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 80, 100, 10)
		gestures.move(2, 220, 100, 20)
		gestures.up(1, 30)
		gestures.up(2, 30)

		expect(calls.zooms).toEqual([40])
		expect(calls.scrolls).toEqual([])
		expect(calls.flings).toEqual([])
		expect(calls.leftClicks).toBe(0)
		expect(calls.rightClicks).toBe(0)
	})

	it('双指捏合上报缩小', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 120, 100, 10)
		gestures.move(2, 180, 100, 20)
		gestures.up(1, 30)
		gestures.up(2, 30)

		expect(calls.zooms).toEqual([-40])
		expect(calls.scrolls).toEqual([])
		expect(calls.flings).toEqual([])
	})

	it('捏合判定后继续移动会连续上报缩放', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 80, 100, 10)
		gestures.move(2, 220, 100, 20)
		gestures.move(1, 70, 100, 30)
		gestures.move(2, 230, 100, 40)
		gestures.up(1, 50)
		gestures.up(2, 50)

		expect(calls.zooms).toEqual([40, 10, 10])
		expect(calls.scrolls).toEqual([])
	})

	it('两指同向移动时不会因为手指速度差误判为捏合', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 130, 100, 10)
		gestures.move(2, 204, 100, 20)
		gestures.up(1, 30)
		gestures.up(2, 30)

		expect(calls.scrolls).toEqual([[17, 0]])
		expect(calls.zooms).toEqual([])
	})

	it('两指垂直于初始连线张开也识别为捏合', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 100, 80, 10)
		gestures.move(2, 200, 120, 20)
		gestures.up(1, 30)
		gestures.up(2, 30)

		expect(calls.zooms).toHaveLength(1)
		expect(calls.zooms[0]).toBeGreaterThan(0)
		expect(calls.scrolls).toEqual([])
		expect(calls.flings).toEqual([])
	})

	it('两指中只有一根移动超过宽限期后按滚动处理', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 130, 100, 90)
		gestures.move(1, 150, 100, 180)
		gestures.up(1, 200)
		gestures.up(2, 200)

		expect(calls.scrolls).toEqual([[25, 0]])
		expect(calls.zooms).toEqual([])
	})

	it('两指按下后停顿再捏合仍识别为捏合', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 80, 100, 120)
		gestures.move(2, 220, 100, 130)
		gestures.up(1, 140)
		gestures.up(2, 140)

		expect(calls.zooms).toEqual([40])
		expect(calls.scrolls).toEqual([])
	})

	it('双指先滚动再捏合不会中途切换成缩放', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 110, 100, 10)
		gestures.move(2, 210, 100, 20)
		gestures.move(1, 90, 100, 30)
		gestures.move(2, 230, 100, 40)
		gestures.up(1, 50)
		gestures.up(2, 50)

		expect(calls.scrolls).toEqual([
			[10, 0],
			[-10, 0],
			[10, 0],
		])
		expect(calls.zooms).toEqual([])
	})

	it('快速双指松手上报惯性速度', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 100, 100, 0)
		gestures.down(2, 200, 100, 0)
		gestures.move(1, 120, 100, 10)
		gestures.move(2, 240, 100, 20)
		gestures.up(1, 30)
		gestures.up(2, 30)

		expect(calls.flings).toHaveLength(1)
		const [vx, vy] = calls.flings[0]
		expect(vx).toBeGreaterThan(1000)
		expect(vy).toBe(0)
	})

	it('取消的手势不触发点击', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 10, 10, 0)
		gestures.cancel(1, 100)

		expect(calls.leftClicks).toBe(0)
		expect(calls.rightClicks).toBe(0)
	})

	it('重置时结束仍在进行的拖拽', () => {
		const { calls, gestures } = fixture()
		gestures.down(1, 50, 50, 0)
		gestures.up(1, 80)
		gestures.down(1, 50, 50, 200)
		gestures.move(1, 70, 50, 210)
		gestures.reset()

		expect(calls.dragStarts).toBe(1)
		expect(calls.dragEnds).toBe(1)
	})
})

describe('ScrollMomentum', () => {
	it('拒绝过小和非有限的初速度', () => {
		const momentum = new ScrollMomentum()
		expect(momentum.start(10, 0)).toBe(false)
		expect(momentum.start(Number.NaN, 0)).toBe(false)
		expect(momentum.start(0, Number.POSITIVE_INFINITY)).toBe(false)
	})

	it('按指数衰减并在速度过小时停止', () => {
		const momentum = new ScrollMomentum()
		expect(momentum.start(100, 0)).toBe(true)
		const first = momentum.step(0.05)
		expect(first.dx).toBeCloseTo(5)
		expect(first.active).toBe(true)

		let last = first
		for (let i = 0; i < 300 && last.active; i += 1) {
			last = momentum.step(0.05)
		}
		expect(last.active).toBe(false)
		expect(momentum.step(0.05)).toEqual({ dx: 0, dy: 0, active: false })
	})

	it('限制最大速度和时间步长', () => {
		const momentum = new ScrollMomentum()
		expect(momentum.start(10000, 0)).toBe(true)
		expect(momentum.step(1).dx).toBeCloseTo(5000 * 0.05)
	})

	it('stop 立即停止', () => {
		const momentum = new ScrollMomentum()
		momentum.start(100, 0)
		momentum.stop()
		expect(momentum.step(0.05)).toEqual({ dx: 0, dy: 0, active: false })
	})
})
