import { describe, expect, it, vi } from 'vitest'
import {
	describePlaybackError,
	type PlaybackError,
	serverMessageFromNetworkDetails,
} from './errors'

function fakeError(data: NonNullable<PlaybackError['data']>, code = 2) {
	return { code, message: '', data } as unknown as PlaybackError
}

describe('serverMessageFromNetworkDetails', () => {
	it('读出错误信封里的 message', () => {
		const text = JSON.stringify({
			error: { code: 'playlist_unsupported', message: '直播流不支持广告过滤' },
		})
		expect(serverMessageFromNetworkDetails({ responseText: text })).toBe(
			'直播流不支持广告过滤',
		)
	})

	it('非 JSON 正文返回空串', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		expect(
			serverMessageFromNetworkDetails({ responseText: '<html>502</html>' }),
		).toBe('')
		warn.mockRestore()
	})

	it('没有正文或没有 message 时返回空串', () => {
		expect(serverMessageFromNetworkDetails(null)).toBe('')
		expect(serverMessageFromNetworkDetails({})).toBe('')
		expect(
			serverMessageFromNetworkDetails({ responseText: '{"error":{}}' }),
		).toBe('')
	})

	it('正文读不出来时返回空串', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		const binary = {
			get responseText(): string {
				throw new Error('InvalidStateError')
			},
		}
		expect(serverMessageFromNetworkDetails(binary)).toBe('')
		warn.mockRestore()
	})
})

describe('describePlaybackError', () => {
	it('优先显示服务端返回的原因', () => {
		const error = fakeError({
			type: 'networkError',
			details: 'manifestLoadError',
			response: {
				code: 400,
				url: 'http://127.0.0.1:12138/api/bf/adblock/playlist?url=x',
			},
			networkDetails: {
				responseText: '{"error":{"message":"直播流不支持广告过滤"}}',
			},
		})

		const { message, detail } = describePlaybackError(error, 'http://x')
		expect(message).toBe('播放失败：清单加载失败（HTTP 400）')
		expect(detail).toContain('原因：直播流不支持广告过滤')
		expect(detail).toContain(
			'地址：http://127.0.0.1:12138/api/bf/adblock/playlist?url=x',
		)
	})

	it('没有服务端消息时退回 hls.js 的错误信息', () => {
		const error = fakeError({
			details: 'fragLoadError',
			error: { message: 'HTTP Error 500' },
		})
		expect(describePlaybackError(error, 'http://x').detail).toContain(
			'原因：HTTP Error 500',
		)
	})

	it('空错误给通用文案', () => {
		expect(describePlaybackError(null, 'http://x')).toEqual({
			message: '播放失败',
			detail: '播放地址：http://x',
		})
	})
})
