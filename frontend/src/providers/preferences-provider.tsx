import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from 'react'

type Theme = 'light' | 'dark' | 'system'
type Density = 'compact' | 'comfortable'

const THEME_KEY = 'unfurl-theme'
const DENSITY_KEY = 'unfurl-density'
const DARK_QUERY = '(prefers-color-scheme: dark)'

type Preferences = {
	theme: Theme
	density: Density
	setTheme: (theme: Theme) => void
	setDensity: (density: Density) => void
}

const PreferencesContext = createContext<Preferences | null>(null)

function readTheme(): Theme {
	try {
		const stored = localStorage.getItem(THEME_KEY)
		if (stored === 'light' || stored === 'dark' || stored === 'system') {
			return stored
		}
	} catch {
		// Storage may be unavailable; fall back to the system theme.
	}
	return 'system'
}

function readDensity(): Density {
	try {
		const stored = localStorage.getItem(DENSITY_KEY)
		if (stored === 'compact' || stored === 'comfortable') {
			return stored
		}
	} catch {
		// Storage may be unavailable; fall back to the default density.
	}
	return 'compact'
}

function resolveTheme(theme: Theme): 'light' | 'dark' {
	if (theme === 'system') {
		return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light'
	}
	return theme
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
	const [theme, setThemeState] = useState<Theme>(readTheme)
	const [density, setDensityState] = useState<Density>(readDensity)

	useEffect(() => {
		const media = window.matchMedia(DARK_QUERY)
		const apply = () => {
			const next = resolveTheme(theme)
			document.documentElement.classList.toggle('dark', next === 'dark')
			document.documentElement.style.colorScheme = next
		}

		apply()
		if (theme !== 'system') {
			return
		}

		media.addEventListener('change', apply)
		return () => media.removeEventListener('change', apply)
	}, [theme])

	useEffect(() => {
		document.documentElement.dataset.density = density
	}, [density])

	const setTheme = (next: Theme) => {
		try {
			localStorage.setItem(THEME_KEY, next)
		} catch {
			// Persisting is best-effort; the in-memory value still applies.
		}
		setThemeState(next)
	}

	const setDensity = (next: Density) => {
		try {
			localStorage.setItem(DENSITY_KEY, next)
		} catch {
			// Persisting is best-effort; the in-memory value still applies.
		}
		setDensityState(next)
	}

	return (
		<PreferencesContext.Provider
			value={{
				theme,
				density,
				setTheme,
				setDensity,
			}}
		>
			{children}
		</PreferencesContext.Provider>
	)
}

export function usePreferences(): Preferences {
	const context = useContext(PreferencesContext)
	if (!context) {
		throw new Error('usePreferences must be used within PreferencesProvider')
	}
	return context
}
