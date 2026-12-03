import { ThemeProvider } from '@/components/theme-provider'
import { ThemeToggle } from '@/components/theme-toggle'
import { Button } from '@/components/ui/button'

export default function App() {
	return (
		<ThemeProvider>
			<main className="relative flex min-h-screen flex-col items-center justify-center gap-4 bg-background text-foreground">
				<div className="absolute top-4 right-4">
					<ThemeToggle />
				</div>
				<h1 className="text-2xl font-semibold tracking-tight">Unfurl</h1>
				<Button>骨架就位</Button>
			</main>
		</ThemeProvider>
	)
}
