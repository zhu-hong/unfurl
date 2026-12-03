import { Monitor, Moon, Rows3, Rows4, Sun } from 'lucide-react'
import { usePreferences } from '@/components/preferences-provider'
import { Button } from '@/components/ui/button'
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import { APP_NAME, APP_VERSION } from '@/config/app'

const themeOptions = [
	{ value: 'light', label: '浅色', icon: Sun },
	{ value: 'dark', label: '深色', icon: Moon },
	{ value: 'system', label: '跟随系统', icon: Monitor },
] as const

const densityOptions = [
	{ value: 'compact', label: '紧凑', icon: Rows3 },
	{ value: 'comfortable', label: '宽松', icon: Rows4 },
] as const

type SettingsDialogProps = {
	open: boolean
	onOpenChange: (open: boolean) => void
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
	const { theme, density, setTheme, setDensity } = usePreferences()

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>外观</DialogTitle>
				</DialogHeader>

				<div className="space-y-5">
					<section className="space-y-2">
						<h3 className="text-sm font-medium">主题</h3>
						<div className="flex gap-1.5">
							{themeOptions.map(({ value, label, icon: Icon }) => (
								<Button
									key={value}
									variant={theme === value ? 'default' : 'outline'}
									size="sm"
									className="flex-1 gap-1.5"
									onClick={() => setTheme(value)}
								>
									<Icon />
									{label}
								</Button>
							))}
						</div>
					</section>

					<section className="space-y-2">
						<h3 className="text-sm font-medium">密度</h3>
						<div className="flex gap-1.5">
							{densityOptions.map(({ value, label, icon: Icon }) => (
								<Button
									key={value}
									variant={density === value ? 'default' : 'outline'}
									size="sm"
									className="flex-1 gap-1.5"
									onClick={() => setDensity(value)}
								>
									<Icon />
									{label}
								</Button>
							))}
						</div>
					</section>
				</div>

				<p className="border-t border-border pt-3 text-xs text-muted-foreground">
					{APP_NAME} v{APP_VERSION}
				</p>
			</DialogContent>
		</Dialog>
	)
}
