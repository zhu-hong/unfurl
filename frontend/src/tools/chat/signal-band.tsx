import { cn } from 'cn'
import type { CSSProperties, ReactElement } from 'react'
import type { ChatState } from '@/lib/chat'

export type SignalPhase = 'off' | 'flowing' | 'idle' | 'active'

// 与服务端文本上限一致；只用来决定波形振幅的上限。
const LEVEL_MAX_DRAFT = 2000

export function signalPhase(state: ChatState, draftCount: number): SignalPhase {
	if (state === 'closed') {
		return 'off'
	}
	if (state === 'connecting' || state === 'reconnecting') {
		return 'flowing'
	}
	return draftCount > 0 ? 'active' : 'idle'
}

export function signalLevel(draftCount: number): number {
	if (draftCount <= 0) {
		return 0
	}
	return Math.min(
		1,
		0.35 + (0.65 * Math.log1p(draftCount)) / Math.log1p(LEVEL_MAX_DRAFT),
	)
}

// 固定系数只负责形状，不用随机数；振幅由草稿字数和相位类提供。
function makeProfile(count: number): number[] {
	return Array.from({ length: count }, (_, index) => {
		const progress = index / (count - 1)
		const envelope = 0.45 + 0.55 * Math.sin(progress * Math.PI)
		const shape = Math.abs(Math.sin(index * 1.17 + 0.6))
		return 0.22 + 0.78 * envelope * shape
	})
}

const BAND_PROFILE = makeProfile(24)
const FIELD_PROFILE = makeProfile(32)

export type SignalBandProps = {
	state: ChatState
	draftCount?: number
	burst?: number
	variant?: 'band' | 'field'
	className?: string
}

export function SignalBand({
	state,
	draftCount = 0,
	burst = 0,
	variant = 'band',
	className,
}: SignalBandProps): ReactElement {
	const field = variant === 'field'
	const phase = field ? signalPhase(state, 0) : signalPhase(state, draftCount)
	const profile = field ? FIELD_PROFILE : BAND_PROFILE
	const level = field ? 1 : Math.max(signalLevel(draftCount), 0.28)
	const tone =
		phase === 'active'
			? 'text-primary'
			: phase === 'off'
				? 'text-muted-foreground/25'
				: 'text-muted-foreground/50'

	return (
		<div
			aria-hidden="true"
			data-slot="signal-band"
			data-phase={phase}
			data-variant={variant}
			className={cn(
				'pointer-events-none relative flex w-full shrink-0 items-center overflow-hidden',
				field ? 'h-12 w-52 max-w-full' : 'h-4',
				tone,
				className,
			)}
		>
			{phase === 'flowing' ? (
				<span className="chat-signal-flowline motion-reduce:animate-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2" />
			) : (
				<span
					className={cn(
						'flex h-full w-full items-center justify-between',
						field &&
							phase === 'idle' &&
							'origin-center motion-safe:animate-[chat-signal-breathe_3.6s_ease-in-out_infinite]',
					)}
				>
					{profile.map((value, index) => {
						const height = Math.max(
							phase === 'off' ? 7 : phase === 'idle' ? 18 : 14,
							Math.round(value * (phase === 'active' ? level : 0.7) * 100),
						)
						return (
							<span
								key={index}
								className={cn(
									'block flex-none rounded-full bg-current',
									field ? 'w-1' : 'w-0.5',
									phase === 'active' &&
										'motion-safe:animate-[chat-signal-wave_1.15s_ease-in-out_infinite_alternate]',
								)}
								style={
									{
										height: `${height}%`,
										animationDelay: `${-(index * 73)}ms`,
									} satisfies CSSProperties
								}
							/>
						)
					})}
				</span>
			)}
			{!field && burst > 0 && (
				<span
					key={burst}
					className="chat-signal-sweep pointer-events-none absolute inset-y-0 left-0 w-1/4 motion-reduce:hidden"
				/>
			)}
		</div>
	)
}
