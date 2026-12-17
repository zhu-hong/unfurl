import { Label } from '@/components/ui/label'
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
} from '@/components/ui/sheet'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
	SENSITIVITY_MAX,
	SENSITIVITY_MIN,
	SENSITIVITY_STEP,
	type TrackpadSettings,
} from './settings'

type SettingsSheetProps = {
	open: boolean
	onOpenChange: (open: boolean) => void
	settings: TrackpadSettings
	onChange: (settings: TrackpadSettings) => void
}

export function SettingsSheet({
	open,
	onOpenChange,
	settings,
	onChange,
}: SettingsSheetProps) {
	const changeSensitivity = (values: number | readonly number[]) => {
		const next = Array.isArray(values) ? values[0] : values
		if (typeof next !== 'number' || !Number.isFinite(next)) {
			return
		}
		onChange({ ...settings, sensitivity: next })
	}

	return (
		<Sheet open={open} onOpenChange={onOpenChange}>
			<SheetContent
				side="bottom"
				className="mx-auto max-h-[calc(100dvh-2rem)] w-full max-w-md gap-0 overflow-y-auto rounded-t-xl p-0"
			>
				<SheetHeader>
					<SheetTitle>设置</SheetTitle>
				</SheetHeader>
				<div className="flex flex-col gap-5 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
					<div className="flex flex-col gap-2">
						<div className="flex items-center justify-between gap-3">
							<span className="text-sm leading-none font-medium">灵敏度</span>
							<span className="text-xs text-muted-foreground tabular-nums">
								{settings.sensitivity.toFixed(1)}×
							</span>
						</div>
						<Slider
							aria-label="灵敏度"
							min={SENSITIVITY_MIN}
							max={SENSITIVITY_MAX}
							step={SENSITIVITY_STEP}
							value={[settings.sensitivity]}
							onValueChange={changeSensitivity}
						/>
					</div>
					<div className="flex items-center justify-between gap-3">
						<Label htmlFor="trackpad-invert-scroll">反向滚动</Label>
						<Switch
							id="trackpad-invert-scroll"
							checked={settings.invertScroll}
							onCheckedChange={(checked) => {
								onChange({ ...settings, invertScroll: checked })
							}}
						/>
					</div>
					<div className="flex items-center justify-between gap-3">
						<Label htmlFor="trackpad-inertia">惯性滚动</Label>
						<Switch
							id="trackpad-inertia"
							checked={settings.inertiaEnabled}
							onCheckedChange={(checked) => {
								onChange({ ...settings, inertiaEnabled: checked })
							}}
						/>
					</div>
				</div>
			</SheetContent>
		</Sheet>
	)
}
