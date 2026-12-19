import { ApiError } from './http-core'

type WorkerMessage =
	| { type: 'progress'; loaded: number; total: number }
	| { type: 'done'; hash: string }
	| { type: 'error'; message: string }

export type HashFileOptions = {
	signal?: AbortSignal
	onProgress?: (loaded: number, total: number) => void
}

// hashFileSha256 在 Web Worker 里用 hash-wasm 计算内容哈希：≤32 MiB 全量
// SHA-256，大文件按 chat-hash-plan 的抽样规则。局域网 http 页面没有
// crypto.subtle，所以不用 Web Crypto。
export function hashFileSha256(
	file: File,
	options: HashFileOptions = {},
): Promise<string> {
	return new Promise((resolve, reject) => {
		const signal = options.signal
		if (signal?.aborted) {
			reject(new ApiError('aborted', '请求已取消'))
			return
		}
		const worker = new Worker(
			new URL('./chat-hash-worker.ts', import.meta.url),
			{
				type: 'module',
			},
		)
		let settled = false
		const cleanup = () => {
			worker.terminate()
			signal?.removeEventListener('abort', onAbort)
		}
		const finish = (fn: () => void) => {
			if (settled) {
				return
			}
			settled = true
			cleanup()
			fn()
		}
		const onAbort = () => {
			finish(() => reject(new ApiError('aborted', '请求已取消')))
		}
		signal?.addEventListener('abort', onAbort, { once: true })

		worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
			const message = event.data
			if (settled) {
				return
			}
			switch (message.type) {
				case 'progress':
					options.onProgress?.(message.loaded, message.total)
					break
				case 'done':
					finish(() => resolve(message.hash))
					break
				case 'error':
					finish(() => reject(new Error(message.message || '文件读取失败')))
					break
			}
		}
		worker.onerror = (event) => {
			console.error('chat: 哈希计算线程出错', event.error ?? event.message)
			finish(() => reject(new Error('文件读取失败')))
		}
		try {
			worker.postMessage({ file })
		} catch (cause) {
			console.error('chat: 发送哈希任务失败', cause)
			finish(() => reject(new Error('文件读取失败')))
		}
	})
}
