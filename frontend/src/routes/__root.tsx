import { createRootRoute, Outlet } from '@tanstack/react-router'
import { ThemeProvider } from '@/components/theme-provider'

function RootLayout() {
	return (
		<ThemeProvider>
			<Outlet />
		</ThemeProvider>
	)
}

export const Route = createRootRoute({ component: RootLayout })
