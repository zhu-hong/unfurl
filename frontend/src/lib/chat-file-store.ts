import { create } from 'zustand'

export type UploadState =
	| 'waiting'
	| 'hashing'
	| 'uploading'
	| 'finishing'
	| 'ready'
	| 'failed'

export type UploadTask = {
	id: string
	uploadId: string | null
	name: string
	size: number
	mime: string
	lastModified: number
	state: UploadState
	// 当前阶段已处理字节：读取中/上传中为已读或已发字节，校验中为文件大小。
	loaded: number
	error?: string
}

export type DownloadState = 'starting' | 'downloading' | 'done' | 'failed'

export type DownloadTask = {
	state: DownloadState
	received: number
	total: number
	path?: string
	message?: string
}

type ChatFileStore = {
	// 多文件上传任务；完成并发出消息后移除，失败/待发送时保留供重试。
	uploads: UploadTask[]
	// 下载状态按 file.url 索引，多条同 URL 的消息共享一个状态。
	downloads: Record<string, DownloadTask>
	addUpload: (task: UploadTask) => void
	patchUpload: (id: string, patch: Partial<UploadTask>) => void
	removeUpload: (id: string) => void
	setDownload: (url: string, patch: Partial<DownloadTask> | null) => void
}

export const useChatFileStore = create<ChatFileStore>((set) => ({
	uploads: [],
	downloads: {},
	addUpload: (task) => set((state) => ({ uploads: [...state.uploads, task] })),
	patchUpload: (id, patch) =>
		set((state) => ({
			uploads: state.uploads.map((task) =>
				task.id === id ? { ...task, ...patch } : task,
			),
		})),
	removeUpload: (id) =>
		set((state) => ({
			uploads: state.uploads.filter((task) => task.id !== id),
		})),
	setDownload: (url, patch) =>
		set((state) => {
			if (patch === null) {
				const next = { ...state.downloads }
				delete next[url]
				return { downloads: next }
			}
			const current: DownloadTask = state.downloads[url] ?? {
				state: 'starting',
				received: 0,
				total: 0,
			}
			return {
				downloads: { ...state.downloads, [url]: { ...current, ...patch } },
			}
		}),
}))

export function addUploadTask(task: UploadTask): void {
	useChatFileStore.getState().addUpload(task)
}

export function patchUploadTask(id: string, patch: Partial<UploadTask>): void {
	useChatFileStore.getState().patchUpload(id, patch)
}

export function removeUploadTask(id: string): void {
	useChatFileStore.getState().removeUpload(id)
}

export function setDownloadTask(
	url: string,
	patch: Partial<DownloadTask>,
): void {
	useChatFileStore.getState().setDownload(url, patch)
}

export function clearDownloadTask(url: string): void {
	useChatFileStore.getState().setDownload(url, null)
}
