import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from 'react'

type Theme = 'light' | 'dark' | 'system'
type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'unfurl-theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

type ThemeContextValue = {
	theme: Theme
	resolvedTheme: ResolvedTheme
	setTheme: (theme: Theme) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function readStoredTheme(): Theme {
	try {
		const stored = localStorage.getItem(STORAGE_KEY)
		if (stored === 'light' || stored === 'dark' || stored === 'system') {
			return stored
		}
	} catch {
		// Storage may be unavailable; fall back to the system theme.
	}
	return 'system'
}

function resolveTheme(theme: Theme): ResolvedTheme {
	if (theme === 'system') {
		return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light'
	}
	return theme
}

export function ThemeProvider({ children }: { children: ReactNode }) {
	const [theme, setThemeState] = useState<Theme>(readStoredTheme)
	const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
		resolveTheme(theme),
	)

	useEffect(() => {
		const media = window.matchMedia(DARK_QUERY)
		const apply = () => {
			const next =
				theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
			setResolvedTheme(next)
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

	const setTheme = (next: Theme) => {
		try {
			localStorage.setItem(STORAGE_KEY, next)
		} catch {
			// Persisting is best-effort; the in-memory theme still applies.
		}
		setThemeState(next)
	}

	return (
		<ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
			{children}
		</ThemeContext.Provider>
	)
}

export function useTheme(): ThemeContextValue {
	const context = useContext(ThemeContext)
	if (!context) {
		throw new Error('useTheme must be used within ThemeProvider')
	}
	return context
}
