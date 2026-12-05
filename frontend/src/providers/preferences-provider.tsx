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
	} catch (cause) {
		// 存储不可用时就回退到系统主题，但错误要留痕。
		console.warn('读取主题设置失败，回退到系统主题', cause)
	}
	return 'system'
}

function readDensity(): Density {
	try {
		const stored = localStorage.getItem(DENSITY_KEY)
		if (stored === 'compact' || stored === 'comfortable') {
			return stored
		}
	} catch (cause) {
		// 存储不可用时就回退到默认密度，但错误要留痕。
		console.warn('读取密度设置失败，回退到紧凑密度', cause)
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
		} catch (cause) {
			// 持久化失败不影响本次切换，下次启动会回到默认值。
			console.warn('保存主题设置失败', cause)
		}
		setThemeState(next)
	}

	const setDensity = (next: Density) => {
		try {
			localStorage.setItem(DENSITY_KEY, next)
		} catch (cause) {
			// 持久化失败不影响本次切换，下次启动会回到默认值。
			console.warn('保存密度设置失败', cause)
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
