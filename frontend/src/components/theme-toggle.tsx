import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from '@/components/theme-provider'
import { Button } from '@/components/ui/button'

const options = [
	{ value: 'light', label: '浅色', icon: Sun },
	{ value: 'dark', label: '深色', icon: Moon },
	{ value: 'system', label: '跟随系统', icon: Monitor },
] as const

export function ThemeToggle() {
	const { theme, setTheme } = useTheme()

	return (
		<div
			role="group"
			aria-label="主题"
			className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-1"
		>
			{options.map(({ value, label, icon: Icon }) => (
				<Button
					key={value}
					variant={theme === value ? 'default' : 'ghost'}
					size="icon-sm"
					aria-label={label}
					aria-pressed={theme === value}
					onClick={() => setTheme(value)}
				>
					<Icon />
				</Button>
			))}
		</div>
	)
}
