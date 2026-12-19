import { toast } from '@/components/ui/toast'
import type { ChatFile } from './chat'
import {
	clearDownloadTask,
	setDownloadTask,
	useChatFileStore,
} from './chat-file-store'
import { errorMessage } from './error-message'

let eventsStarted = false

// applyChatDownloadEvent 把 Wails 事件负载写进按 url 索引的下载状态。
// 负载来自绑定层，逐字段校验类型，坏数据只记录不写 store。
export function applyChatDownloadEvent(raw: unknown): void {
	if (!raw || typeof raw !== 'object') {
		console.warn('chat: 下载事件格式不对', raw)
		return
	}
	const payload = raw as Record<string, unknown>
	const url = typeof payload.url === 'string' ? payload.url : ''
	const state = payload.state
	if (
		url === '' ||
		(state !== 'downloading' && state !== 'done' && state !== 'failed')
	) {
		console.warn('chat: 下载事件缺少字段', raw)
		return
	}
	setDownloadTask(url, {
		state,
		received: typeof payload.received === 'number' ? payload.received : 0,
		total: typeof payload.total === 'number' ? payload.total : 0,
		path: typeof payload.path === 'string' ? payload.path : undefined,
		message: typeof payload.message === 'string' ? payload.message : undefined,
	})
}

// startChatDownloadEvents 在应用启动时订阅一次 Wails 下载事件。
export function startChatDownloadEvents(): void {
	if (typeof hasWails === 'undefined' || !hasWails || eventsStarted) {
		return
	}
	eventsStarted = true
	void (async () => {
		try {
			const { Events } = await import('@wailsio/runtime')
			Events.On('chat:download', (event) => {
				applyChatDownloadEvent(event.data)
			})
		} catch (cause) {
			eventsStarted = false
			console.error('chat: 订阅下载事件失败', cause)
		}
	})()
}

// startChatDownload 在 Wails 窗口里打开保存框并启动后台下载。
export async function startChatDownload(file: ChatFile): Promise<void> {
	if (typeof hasWails === 'undefined' || !hasWails) {
		return
	}
	const current = useChatFileStore.getState().downloads[file.url]
	if (current && current.state !== 'failed') {
		return
	}
	setDownloadTask(file.url, {
		state: 'starting',
		received: 0,
		total: file.size,
		path: undefined,
		message: undefined,
	})
	try {
		const { StartDownload } = await import(
			'../../bindings/local/unfurl/internal/service/fileservice'
		)
		const started = await StartDownload(file.url, file.name)
		if (!started.TaskID) {
			clearDownloadTask(file.url)
			return
		}
		// 事件通常在返回前就到了；没有事件时先进入下载态。
		const after = useChatFileStore.getState().downloads[file.url]
		if (after && after.state === 'starting') {
			setDownloadTask(file.url, {
				state: 'downloading',
				received: 0,
				total: file.size,
			})
		}
	} catch (cause) {
		console.error('chat: 启动下载失败', cause)
		clearDownloadTask(file.url)
		toast.add({ type: 'error', title: errorMessage(cause) })
	}
}
