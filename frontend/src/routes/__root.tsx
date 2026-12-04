import { createRootRoute } from '@tanstack/react-router'
import { AppShell } from '@/components/layout/app-shell'
import { PreferencesProvider } from '@/providers/preferences-provider'

function RootLayout() {
	return (
		<PreferencesProvider>
			<AppShell />
		</PreferencesProvider>
	)
}

export const Route = createRootRoute({ component: RootLayout })
