import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	DEFAULT_TRACKPAD_SETTINGS,
	loadTrackpadSettings,
	normalizeTrackpadSettings,
	parseTrackpadSettings,
	saveTrackpadSettings,
	TRACKPAD_SETTINGS_KEY,
	type TrackpadSettingsStorage,
} from './settings'

function memoryStorage(initial?: string) {
	const values = new Map<string, string>()
	if (initial !== undefined) {
		values.set(TRACKPAD_SETTINGS_KEY, initial)
	}
	const storage: TrackpadSettingsStorage = {
		getItem: (key) => values.get(key) ?? null,
		setItem: (key, value) => {
			values.set(key, value)
		},
	}
	return { storage, values }
}

afterEach(() => {
	vi.restoreAllMocks()
})

describe('normalizeTrackpadSettings', () => {
	it('没有数据时使用默认值', () => {
		expect(normalizeTrackpadSettings(undefined)).toEqual(
			DEFAULT_TRACKPAD_SETTINGS,
		)
		expect(normalizeTrackpadSettings(null)).toEqual(DEFAULT_TRACKPAD_SETTINGS)
	})

	it('灵敏度限制在 1 到 5 并按 0.1 取整', () => {
		expect(normalizeTrackpadSettings({ sensitivity: 0.1 }).sensitivity).toBe(1)
		expect(normalizeTrackpadSettings({ sensitivity: 9 }).sensitivity).toBe(5)
		expect(normalizeTrackpadSettings({ sensitivity: 1.26 }).sensitivity).toBe(
			1.3,
		)
	})

	it('非正值和非有限值回退默认灵敏度', () => {
		expect(normalizeTrackpadSettings({ sensitivity: 0 }).sensitivity).toBe(1.5)
		expect(normalizeTrackpadSettings({ sensitivity: -2 }).sensitivity).toBe(1.5)
		expect(
			normalizeTrackpadSettings({ sensitivity: Number.NaN }).sensitivity,
		).toBe(1.5)
	})

	it('布尔项只接受布尔值', () => {
		expect(
			normalizeTrackpadSettings({
				invertScroll: true,
				inertiaEnabled: false,
			}),
		).toEqual({ sensitivity: 1.5, invertScroll: true, inertiaEnabled: false })
		expect(
			normalizeTrackpadSettings({
				invertScroll: 'yes',
				inertiaEnabled: 0,
			}),
		).toEqual(DEFAULT_TRACKPAD_SETTINGS)
	})
})

describe('设置存取', () => {
	it('解析合法 JSON，非法 JSON 回退默认值', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		expect(
			parseTrackpadSettings(
				'{"sensitivity":2,"invertScroll":true,"inertiaEnabled":false}',
			),
		).toEqual({ sensitivity: 2, invertScroll: true, inertiaEnabled: false })
		expect(parseTrackpadSettings(null)).toEqual(DEFAULT_TRACKPAD_SETTINGS)
		expect(parseTrackpadSettings('not json')).toEqual(DEFAULT_TRACKPAD_SETTINGS)
		expect(warn).toHaveBeenCalledTimes(1)
	})

	it('保存后能读回', () => {
		const { storage } = memoryStorage()
		saveTrackpadSettings(
			{ sensitivity: 2.2, invertScroll: true, inertiaEnabled: false },
			storage,
		)
		expect(loadTrackpadSettings(storage)).toEqual({
			sensitivity: 2.2,
			invertScroll: true,
			inertiaEnabled: false,
		})
	})

	it('读取存储失败时用默认值并留下警告', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const storage: TrackpadSettingsStorage = {
			getItem: () => {
				throw new Error('denied')
			},
			setItem: () => {},
		}
		expect(loadTrackpadSettings(storage)).toEqual(DEFAULT_TRACKPAD_SETTINGS)
		expect(warn).toHaveBeenCalledTimes(1)

		storage.setItem = () => {
			throw new Error('quota')
		}
		expect(() =>
			saveTrackpadSettings(DEFAULT_TRACKPAD_SETTINGS, storage),
		).not.toThrow()
		expect(warn).toHaveBeenCalledTimes(2)
	})
})
