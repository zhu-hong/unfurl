import { Monitor, Moon, Rows3, Rows4, Sun } from 'lucide-react'
import { SettingsGroup } from '@/components/settings/settings-group'
import { Button } from '@/components/ui/button'
import { usePreferences } from '@/providers/preferences-provider'

const themeOptions = [
	{ value: 'light', label: '浅色', icon: Sun },
	{ value: 'dark', label: '深色', icon: Moon },
	{ value: 'system', label: '跟随系统', icon: Monitor },
] as const

const densityOptions = [
	{ value: 'compact', label: '紧凑', icon: Rows3 },
	{ value: 'comfortable', label: '宽松', icon: Rows4 },
] as const

export function AppearanceSection() {
	const { theme, density, setTheme, setDensity } = usePreferences()

	return (
		<div className="space-y-6">
			<SettingsGroup title="主题">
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
			</SettingsGroup>

			<SettingsGroup title="密度">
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
			</SettingsGroup>
		</div>
	)
}
