import { createRootRoute } from '@tanstack/react-router'
import { AppShell } from '@/components/app-shell'
import { PreferencesProvider } from '@/components/preferences-provider'

function RootLayout() {
	return (
		<PreferencesProvider>
			<AppShell />
		</PreferencesProvider>
	)
}

export const Route = createRootRoute({ component: RootLayout })
