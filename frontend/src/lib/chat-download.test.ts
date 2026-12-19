import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/ui/toast', () => ({
	toast: { add: vi.fn() },
}))

import { applyChatDownloadEvent } from './chat-download'
import { useChatFileStore } from './chat-file-store'

describe('applyChatDownloadEvent', () => {
	beforeEach(() => {
		useChatFileStore.setState({ uploads: [], downloads: {} })
	})

	it('按 url 写入下载进度、完成和失败状态', () => {
		applyChatDownloadEvent({
			url: 'http://192.168.1.10:12138/api/chat/files/a/content',
			taskId: 'task',
			state: 'downloading',
			received: 1024,
			total: 4096,
		})
		expect(
			useChatFileStore.getState().downloads[
				'http://192.168.1.10:12138/api/chat/files/a/content'
			],
		).toMatchObject({ state: 'downloading', received: 1024, total: 4096 })

		applyChatDownloadEvent({
			url: 'http://192.168.1.10:12138/api/chat/files/a/content',
			state: 'failed',
			received: 2048,
			total: 4096,
			message: '下载中断：boom',
		})
		expect(
			useChatFileStore.getState().downloads[
				'http://192.168.1.10:12138/api/chat/files/a/content'
			],
		).toMatchObject({ state: 'failed', message: '下载中断：boom' })

		applyChatDownloadEvent({
			url: 'http://192.168.1.10:12138/api/chat/files/a/content',
			state: 'done',
			received: 4096,
			total: 4096,
			path: '/Users/z/Downloads/a.bin',
		})
		expect(
			useChatFileStore.getState().downloads[
				'http://192.168.1.10:12138/api/chat/files/a/content'
			],
		).toMatchObject({
			state: 'done',
			path: '/Users/z/Downloads/a.bin',
			message: undefined,
		})
	})

	it('忽略字段缺失或未知状态的负载', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		applyChatDownloadEvent({ state: 'downloading', received: 1, total: 2 })
		applyChatDownloadEvent({
			url: 'http://example.test/a',
			state: 'paused',
			received: 1,
		})
		applyChatDownloadEvent('not-an-object')
		expect(useChatFileStore.getState().downloads).toEqual({})
		expect(warn).toHaveBeenCalledTimes(3)
		warn.mockRestore()
	})
})
