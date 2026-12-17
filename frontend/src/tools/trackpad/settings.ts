export type TrackpadSettings = {
	sensitivity: number
	invertScroll: boolean
	inertiaEnabled: boolean
}

export type TrackpadSettingsStorage = Pick<Storage, 'getItem' | 'setItem'>

export const TRACKPAD_SETTINGS_KEY = 'unfurl-trackpad'
export const SENSITIVITY_MIN = 1
export const SENSITIVITY_MAX = 5
export const SENSITIVITY_STEP = 0.1

export const DEFAULT_TRACKPAD_SETTINGS: TrackpadSettings = {
	sensitivity: 1.5,
	invertScroll: false,
	inertiaEnabled: true,
}

function defaults(): TrackpadSettings {
	return { ...DEFAULT_TRACKPAD_SETTINGS }
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback
}

export function normalizeTrackpadSettings(input: unknown): TrackpadSettings {
	const source = isRecord(input) ? input : {}
	const rawSensitivity = source.sensitivity
	let sensitivity = DEFAULT_TRACKPAD_SETTINGS.sensitivity
	if (
		typeof rawSensitivity === 'number' &&
		Number.isFinite(rawSensitivity) &&
		rawSensitivity > 0
	) {
		const clamped = Math.min(
			SENSITIVITY_MAX,
			Math.max(SENSITIVITY_MIN, rawSensitivity),
		)
		sensitivity = Math.round(clamped * 10) / 10
	}
	return {
		sensitivity,
		invertScroll: readBoolean(
			source.invertScroll,
			DEFAULT_TRACKPAD_SETTINGS.invertScroll,
		),
		inertiaEnabled: readBoolean(
			source.inertiaEnabled,
			DEFAULT_TRACKPAD_SETTINGS.inertiaEnabled,
		),
	}
}

export function parseTrackpadSettings(raw: string | null): TrackpadSettings {
	if (!raw) {
		return defaults()
	}
	try {
		return normalizeTrackpadSettings(JSON.parse(raw) as unknown)
	} catch (cause) {
		console.warn('触摸板设置：解析失败，使用默认值', cause)
		return defaults()
	}
}

function browserStorage(): TrackpadSettingsStorage | undefined {
	if (typeof window === 'undefined') {
		return undefined
	}
	try {
		return window.localStorage
	} catch (cause) {
		console.warn('触摸板设置：无法访问本地存储', cause)
		return undefined
	}
}

export function loadTrackpadSettings(
	storage?: TrackpadSettingsStorage,
): TrackpadSettings {
	const target = storage ?? browserStorage()
	if (!target) {
		return defaults()
	}
	try {
		return parseTrackpadSettings(target.getItem(TRACKPAD_SETTINGS_KEY))
	} catch (cause) {
		console.warn('触摸板设置：读取失败，使用默认值', cause)
		return defaults()
	}
}

export function saveTrackpadSettings(
	settings: TrackpadSettings,
	storage?: TrackpadSettingsStorage,
): void {
	const target = storage ?? browserStorage()
	if (!target) {
		return
	}
	try {
		target.setItem(
			TRACKPAD_SETTINGS_KEY,
			JSON.stringify(normalizeTrackpadSettings(settings)),
		)
	} catch (cause) {
		console.warn('触摸板设置：保存失败，本次设置仍然生效', cause)
	}
}
