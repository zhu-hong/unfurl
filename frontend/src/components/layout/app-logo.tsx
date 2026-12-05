import { cn } from 'cn'
import { useRef } from 'react'
import { useHoverSpin } from '@/hooks/use-hover-spin'

// 首页大图标：不带底板的 logo。扇面取前景色，随亮暗主题翻转；
// 描边和中心点用 --logo-* 变量，两个主题下各留一档对比。
// spin 打开后鼠标悬停会绕红点转起来，只给首页用。
//
// 扇面几何：圆心 (32, 41.25)，半径 26，张角 130°，8 等分，每格 16.25°。
const CX = 32
const CY = 43.5
const FAN_POINTS = [
	[8.436, 32.512],
	[12.452, 26.357],
	[18.03, 21.572],
	[24.724, 18.539],
	[32.0, 17.5],
	[39.276, 18.539],
	[45.97, 21.572],
	[51.548, 26.357],
	[55.564, 32.512],
] as const

// 骨在轴下露出的那一截就是柄：小骨等长，两侧大骨比它们略长一点
const BONE_TAIL = 3.0
const BONE_TAIL_OUT = 3.533
const boneTail = (i: number) => (i === 0 || i === 8 ? BONE_TAIL_OUT : BONE_TAIL)

const leaf = (i: number) => {
	const [x1, y1] = FAN_POINTS[i]
	const [x2, y2] = FAN_POINTS[i + 1]
	return `M${CX} ${CY} L${x1} ${y1} A26 26 0 0 1 ${x2} ${y2} Z`
}

export function AppLogo({
	className,
	spin = false,
}: {
	className?: string
	spin?: boolean
}) {
	const ref = useRef<SVGSVGElement>(null)
	useHoverSpin(ref, spin)

	return (
		<svg
			ref={ref}
			viewBox="0 0 64 64"
			className={cn('fill-foreground', className)}
			style={{
				// 旋转轴是红点，位于 (32, 43.5)
				transformOrigin: '50% 67.97%',
				willChange: spin ? 'transform' : undefined,
			}}
			aria-hidden="true"
			focusable="false"
		>
			{Array.from({ length: 8 }, (_, i) => (
				<path
					// biome-ignore lint/suspicious/noArrayIndexKey: 扇叶顺序固定，没有更稳定的键
					key={i}
					className={i % 2 === 1 ? 'fill-foreground/85' : undefined}
					d={leaf(i)}
				/>
			))}
			{/* 扇面骨：翼缘到轴心 */}
			<g className="stroke-logo-rib" strokeWidth={1.5} strokeLinecap="round">
				{FAN_POINTS.slice(1, 8).map(([x, y], i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: 扇骨顺序固定，没有更稳定的键
					<line key={i} x1={x} y1={y} x2={CX} y2={CY} />
				))}
			</g>
			<g className="stroke-logo-stem" strokeWidth={2.4} strokeLinecap="round">
				{[0, 8].map((i) => (
					<line
						key={i}
						x1={FAN_POINTS[i][0]}
						y1={FAN_POINTS[i][1]}
						x2={CX}
						y2={CY}
					/>
				))}
			</g>
			{/* 柄骨：轴心到轴下，收细一档，短一点也能分出骨根 */}
			<g className="stroke-logo-rib" strokeWidth={0.9} strokeLinecap="round">
				{FAN_POINTS.slice(1, 8).map(([x, y], i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: 扇骨顺序固定，没有更稳定的键
					<line
						key={i}
						x1={CX}
						y1={CY}
						x2={CX - (x - CX) * (boneTail(i + 1) / 26)}
						y2={CY - (y - CY) * (boneTail(i + 1) / 26)}
					/>
				))}
			</g>
			<g className="stroke-logo-stem" strokeWidth={1.4} strokeLinecap="round">
				{[0, 8].map((i) => (
					<line
						key={i}
						x1={CX}
						y1={CY}
						x2={CX - (FAN_POINTS[i][0] - CX) * (boneTail(i) / 26)}
						y2={CY - (FAN_POINTS[i][1] - CY) * (boneTail(i) / 26)}
					/>
				))}
			</g>
			<circle cx={CX} cy={CY} r="2.1" className="fill-logo-stem" />
			<circle cx={CX} cy={CY} r="0.85" className="fill-logo-core" />
		</svg>
	)
}
