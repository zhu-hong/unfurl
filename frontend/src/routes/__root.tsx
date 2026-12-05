import { createRootRoute } from '@tanstack/react-router'
import { AppShell } from '@/components/layout/app-shell'
import { PreferencesProvider } from '@/providers/preferences-provider'
import { SWRProvider } from '@/providers/swr-provider'

function RootLayout() {
	return (
		<SWRProvider>
			<PreferencesProvider>
				<AppShell />
			</PreferencesProvider>
		</SWRProvider>
	)
}

export const Route = createRootRoute({ component: RootLayout })
