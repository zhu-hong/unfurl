import { type RefObject, useEffect } from 'react'

// 悬停加速旋转的物理模型：角速度指数逼近目标值，起步和收尾都有缓冲，
// 所以是越转越快、渐近封顶，移出后自然减速，而不是线性加减速。
const MAX_SPEED = 18 // rad/s，约 2.9 转/秒
const ACCEL_TAU = 0.9 // 悬停时逼近目标速度的时间常数
const DECEL_TAU = 0.65 // 移出后逼近停转的时间常数
const STOP_SPEED = 0.05 // 低于这个速度就停掉 rAF，不再空转
const MAX_STEP = 0.05 // 单帧最大步长，防标签页切回来时跳一大段

export function useHoverSpin(
	ref: RefObject<SVGSVGElement | null>,
	enabled: boolean,
) {
	useEffect(() => {
		const svg = ref.current
		if (!enabled || !svg) {
			return
		}
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
		if (reduced.matches) {
			return
		}

		let hovered = false
		let speed = 0
		let angle = 0
		let last = 0
		let frame: number | null = null

		const step = (now: number) => {
			const dt = last ? Math.min((now - last) / 1000, MAX_STEP) : 0
			last = now
			const target = hovered ? MAX_SPEED : 0
			const tau = hovered ? ACCEL_TAU : DECEL_TAU
			speed += (target - speed) * (1 - Math.exp(-dt / tau))
			angle = (angle + speed * dt) % (Math.PI * 2)
			svg.style.transform = `rotate(${angle}rad)`

			if (!hovered && speed < STOP_SPEED) {
				speed = 0
				frame = null
				return
			}
			frame = requestAnimationFrame(step)
		}

		const run = () => {
			if (frame !== null) {
				return
			}
			last = 0
			frame = requestAnimationFrame(step)
		}

		const onEnter = () => {
			hovered = true
			run()
		}
		const onLeave = () => {
			hovered = false
			run()
		}

		svg.addEventListener('pointerenter', onEnter)
		svg.addEventListener('pointerleave', onLeave)

		return () => {
			svg.removeEventListener('pointerenter', onEnter)
			svg.removeEventListener('pointerleave', onLeave)
			if (frame !== null) {
				cancelAnimationFrame(frame)
			}
			svg.style.transform = ''
		}
	}, [enabled, ref])
}
