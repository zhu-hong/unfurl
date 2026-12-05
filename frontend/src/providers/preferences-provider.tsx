import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from 'react'

type Theme = 'light' | 'dark' | 'system'
type Density = 'compact' | 'comfortable'
type Radius = 'large' | 'small' | 'none'

const THEME_KEY = 'unfurl-theme'
const DENSITY_KEY = 'unfurl-density'
const RADIUS_KEY = 'unfurl-radius'
const DARK_QUERY = '(prefers-color-scheme: dark)'

// View Transitions API 在旧 WebView 里没有，TS 的类型也未必覆盖，单独声明。
type ViewTransitionDocument = Document & {
	startViewTransition?: (callback: () => void) => { finished: Promise<void> }
}

function prefersReducedMotion(): boolean {
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

type Preferences = {
	theme: Theme
	density: Density
	radius: Radius
	setTheme: (theme: Theme) => void
	setDensity: (density: Density) => void
	setRadius: (radius: Radius) => void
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

function readRadius(): Radius {
	try {
		const stored = localStorage.getItem(RADIUS_KEY)
		if (stored === 'large' || stored === 'small' || stored === 'none') {
			return stored
		}
	} catch (cause) {
		// 存储不可用时就回退到小圆角，但错误要留痕。
		console.warn('读取圆角设置失败，回退到小圆角', cause)
	}
	return 'small'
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
	const [radius, setRadiusState] = useState<Radius>(readRadius)
	// 首帧直接换色，不播放切换动画。
	const firstApply = useRef(true)

	useEffect(() => {
		const media = window.matchMedia(DARK_QUERY)

		const applyDom = () => {
			const next = resolveTheme(theme)
			document.documentElement.classList.toggle('dark', next === 'dark')
			document.documentElement.style.colorScheme = next
		}

		// 只有明暗真的变化才走斜切动画；首帧、点「跟随系统」但明暗没变、
		// 浏览器不支持 View Transitions、开了减弱动态效果时都直接换色。
		const apply = () => {
			const next = resolveTheme(theme)
			const current = document.documentElement.classList.contains('dark')
				? 'dark'
				: 'light'
			const doc = document as ViewTransitionDocument
			const canAnimate =
				!firstApply.current &&
				next !== current &&
				!prefersReducedMotion() &&
				typeof doc.startViewTransition === 'function'

			firstApply.current = false
			if (!canAnimate) {
				applyDom()
				return
			}
			doc.startViewTransition?.(applyDom)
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

	useEffect(() => {
		document.documentElement.dataset.radius = radius
	}, [radius])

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

	const setRadius = (next: Radius) => {
		try {
			localStorage.setItem(RADIUS_KEY, next)
		} catch (cause) {
			// 持久化失败不影响本次切换，下次启动会回到默认值。
			console.warn('保存圆角设置失败', cause)
		}
		setRadiusState(next)
	}

	return (
		<PreferencesContext.Provider
			value={{
				theme,
				density,
				radius,
				setTheme,
				setDensity,
				setRadius,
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
