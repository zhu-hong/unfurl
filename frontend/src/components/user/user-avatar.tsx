import { cn } from 'cn'
import { useId, useMemo } from 'react'
import type { EyeGeometry, Point } from './shapes'
import { createAvatarSpec } from './spec'

// 颜色是插画内容的一部分，跟着原项目走，不接主题 token。
// 形状算法来自 https://github.com/txstc55/ugly-avatar （CC BY-NC 4.0），见 NOTICE.md。

type UserAvatarProps = {
	id: string
	name: string
	size?: number
	className?: string
	// 头像旁边已经有名字时传 true，避免读屏重复播报。
	decorative?: boolean
}

function toPoints(points: Point[]): string {
	return points
		.map(
			([x, y]) => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`,
		)
		.join(' ')
}

function eyeContour(eye: EyeGeometry): Point[] {
	return eye.upper.slice(10, 90).concat(eye.lower.slice(10, 90).reverse())
}

export function UserAvatar({
	id,
	name,
	size = 24,
	className,
	decorative = false,
}: UserAvatarProps) {
	const spec = useMemo(() => createAvatarSpec(id, name), [id, name])
	const uid = `avatar-${useId().replace(/:/g, '')}`
	// 缩略图下模糊滤镜和一簇簇发丝只会糊成噪点，按尺寸降级渲染。
	const detailed = size >= 40
	const fuzzy = detailed ? `url(#${uid}-fuzzy)` : undefined

	const hairStride = detailed
		? 1
		: Math.max(1, Math.ceil(spec.hairs.length / 40))
	const hairs =
		hairStride === 1
			? spec.hairs
			: spec.hairs.filter((_, index) => index % hairStride === 0)
	const hairStroke = spec.rainbow ? `url(#${uid}-rainbow)` : spec.hairColor

	const eyeStroke = (spec.exhausted ? 5.0 : 3.0) / spec.faceScale
	const rightEyeTransform = `translate(${spec.distanceBetweenEyes + spec.rightEyeOffset[0]} ${-(spec.eyeHeightOffset + spec.rightEyeOffset[1])})`
	const leftEyeTransform = `translate(${-(spec.distanceBetweenEyes + spec.leftEyeOffset[0])} ${-(spec.eyeHeightOffset + spec.leftEyeOffset[1])})`

	const leftContour = toPoints(eyeContour(spec.eyes.left))
	const rightContour = toPoints(eyeContour(spec.eyes.right))

	const nose = spec.nose
	const noseLine =
		nose.kind === 'line'
			? `M ${nose.left[0]} ${nose.left[1]}, Q${nose.right[0]} ${nose.right[1] * 1.5},${(nose.left[0] + nose.right[0]) / 2} ${-spec.eyeHeightOffset * 0.2}`
			: ''

	return (
		<svg
			viewBox="-100 -100 200 200"
			width={size}
			height={size}
			className={cn('shrink-0', className)}
			role={decorative ? undefined : 'img'}
			aria-label={decorative ? undefined : name || id}
			aria-hidden={decorative ? true : undefined}
			xmlns="http://www.w3.org/2000/svg"
		>
			<defs>
				<clipPath id={`${uid}-left-eye`}>
					<polyline points={leftContour} />
				</clipPath>
				<clipPath id={`${uid}-right-eye`}>
					<polyline points={rightContour} />
				</clipPath>
				{detailed && (
					<filter id={`${uid}-fuzzy`}>
						<feTurbulence
							baseFrequency="0.05"
							numOctaves={3}
							type="turbulence"
							result="noise"
						/>
						<feDisplacementMap in="SourceGraphic" in2="noise" scale="2" />
					</filter>
				)}
				{spec.rainbow && (
					<linearGradient
						id={`${uid}-rainbow`}
						x1="0%"
						y1="0%"
						x2="100%"
						y2="0%"
					>
						<stop offset="0%" stopColor={spec.rainbow.colors[0]} />
						<stop
							offset={spec.rainbow.offset}
							stopColor={spec.rainbow.colors[1]}
						/>
						<stop offset="100%" stopColor={spec.rainbow.colors[2]} />
					</linearGradient>
				)}
			</defs>

			<rect x={-100} y={-100} width={200} height={200} fill={spec.background} />

			<polyline
				points={toPoints(spec.face)}
				fill="#ffc9a9"
				stroke="black"
				strokeWidth={3.0 / spec.faceScale}
				strokeLinejoin="round"
				filter={fuzzy}
			/>

			<g transform={rightEyeTransform}>
				<polyline
					points={rightContour}
					fill="white"
					stroke="white"
					strokeWidth={0}
					strokeLinejoin="round"
					filter={fuzzy}
				/>
				<polyline
					points={toPoints(spec.eyes.right.upper)}
					fill="none"
					stroke="black"
					strokeWidth={eyeStroke}
					strokeLinejoin="round"
					strokeLinecap="round"
					filter={fuzzy}
				/>
				<polyline
					points={toPoints(spec.eyes.right.lower)}
					fill="none"
					stroke="black"
					strokeWidth={eyeStroke}
					strokeLinejoin="round"
					strokeLinecap="round"
					filter={fuzzy}
				/>
				{spec.pupilDots.right.map((dot, index) => (
					<circle
						key={index}
						r={dot.r}
						cx={dot.cx}
						cy={dot.cy}
						stroke="black"
						fill="none"
						strokeWidth={dot.strokeWidth}
						clipPath={`url(#${uid}-right-eye)`}
						filter={fuzzy}
					/>
				))}
			</g>

			<g transform={leftEyeTransform}>
				<polyline
					points={leftContour}
					fill="white"
					stroke="white"
					strokeWidth={0}
					strokeLinejoin="round"
					filter={fuzzy}
				/>
				<polyline
					points={toPoints(spec.eyes.left.upper)}
					fill="none"
					stroke="black"
					strokeWidth={eyeStroke}
					strokeLinejoin="round"
					strokeLinecap="round"
					filter={fuzzy}
				/>
				<polyline
					points={toPoints(spec.eyes.left.lower)}
					fill="none"
					stroke="black"
					strokeWidth={eyeStroke}
					strokeLinejoin="round"
					strokeLinecap="round"
					filter={fuzzy}
				/>
				{spec.pupilDots.left.map((dot, index) => (
					<circle
						key={index}
						r={dot.r}
						cx={dot.cx}
						cy={dot.cy}
						stroke="black"
						fill="none"
						strokeWidth={dot.strokeWidth}
						clipPath={`url(#${uid}-left-eye)`}
						filter={fuzzy}
					/>
				))}
			</g>

			<g>
				{hairs.map((hair, index) => (
					<polyline
						key={index}
						points={toPoints(hair.points)}
						fill="none"
						stroke={hairStroke}
						strokeWidth={hair.strokeWidth}
						strokeLinejoin="round"
						filter={fuzzy}
					/>
				))}
			</g>

			{nose.kind === 'dots' ? (
				<g>
					{nose.left.map((dot, index) => (
						<circle
							key={`left-${index}`}
							r={dot.r}
							cx={dot.cx}
							cy={dot.cy}
							stroke="black"
							fill="none"
							strokeWidth={dot.strokeWidth}
							filter={fuzzy}
						/>
					))}
					{nose.right.map((dot, index) => (
						<circle
							key={`right-${index}`}
							r={dot.r}
							cx={dot.cx}
							cy={dot.cy}
							stroke="black"
							fill="none"
							strokeWidth={dot.strokeWidth}
							filter={fuzzy}
						/>
					))}
				</g>
			) : (
				<path
					d={noseLine}
					fill="none"
					stroke="black"
					strokeWidth={nose.strokeWidth}
					strokeLinejoin="round"
					filter={fuzzy}
				/>
			)}

			<polyline
				points={toPoints(spec.mouth.points)}
				fill="rgb(215,127,140)"
				stroke="black"
				strokeWidth={spec.mouth.strokeWidth}
				strokeLinejoin="round"
				filter={fuzzy}
			/>
		</svg>
	)
}
