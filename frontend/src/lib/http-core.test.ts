import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, fetchJSON } from './http-core'

describe('fetchJSON signal', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('外部 signal 取消时抛 aborted，不当作超时或网络错误', async () => {
		vi.stubGlobal(
			'fetch',
			(_url: string, init: RequestInit) =>
				new Promise((_resolve, reject) => {
					init.signal?.addEventListener('abort', () => {
						reject(new DOMException('aborted', 'AbortError'))
					})
				}),
		)
		const controller = new AbortController()
		const pending = fetchJSON(
			'http://example.test/slow',
			{},
			{
				signal: controller.signal,
				timeoutMs: 10_000,
			},
		)
		controller.abort()
		await expect(pending).rejects.toMatchObject({
			code: 'aborted',
		})
		await expect(pending).rejects.toBeInstanceOf(ApiError)
	})
})
