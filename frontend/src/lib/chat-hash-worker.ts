import { createSHA256 } from 'hash-wasm'
import { hashPreamble, hashRanges, usesSampledHash } from './chat-hash-plan'

type HashRequest = { file: File }

type WorkerScope = {
	onmessage: ((event: MessageEvent<HashRequest>) => void) | null
	postMessage: (message: unknown) => void
}

const scope = self as unknown as WorkerScope
const PROGRESS_INTERVAL_MS = 100

// 在 Worker 里按哈希规则读取文件：小文件全量，大文件只读固定 4 MiB 采样块
// 的头尾整块和中间块的头、中、尾各 4 KiB。避免 8 GiB 的全量哈希占满主线程太久。
scope.onmessage = (event) => {
	const file = event.data.file
	void (async () => {
		try {
			const ranges = hashRanges(file.size)
			const totalWork = ranges.reduce(
				(sum, range) => sum + (range.end - range.start),
				0,
			)
			const hasher = await createSHA256()
			hasher.init()
			if (usesSampledHash(file.size)) {
				hasher.update(hashPreamble(file.size))
			}
			let done = 0
			let lastReport = 0
			for (const range of ranges) {
				const buffer = await file.slice(range.start, range.end).arrayBuffer()
				hasher.update(new Uint8Array(buffer))
				done += buffer.byteLength
				const now = performance.now()
				if (done === totalWork || now - lastReport >= PROGRESS_INTERVAL_MS) {
					lastReport = now
					// 进度按已处理样本占全部样本的比例映射回 file.size，界面
					// 的百分比才不会被「只读 0.4% 字节」卡在 0%。
					const loaded =
						totalWork === 0 ? 0 : Math.round((done / totalWork) * file.size)
					scope.postMessage({ type: 'progress', loaded, total: file.size })
				}
			}
			const hash = hasher.digest('hex')
			scope.postMessage({ type: 'done', hash })
		} catch (cause) {
			scope.postMessage({
				type: 'error',
				message: cause instanceof Error ? cause.message : '文件读取失败',
			})
		}
	})()
}
