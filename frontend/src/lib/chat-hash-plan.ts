// 内容哈希规则与 Go 端的 internal/domain/chatfile/hash.go 保持一致。
// 小文件用全量 SHA-256；超过 32 MiB 的大文件按固定 4 MiB 采样块，只读头尾
// 整块和每个中间块的头、中、尾各 4 KiB 做 SHA-256，以少量读取换取秒传速度。
// 采样块与 16 MiB 的上传分片大小无关。
export const HASH_SAMPLE_BLOCK_SIZE = 4 * 1024 * 1024
export const SAMPLED_HASH_THRESHOLD = 32 * 1024 * 1024
export const HASH_SAMPLE_SIZE = 4 * 1024
const SAMPLED_HASH_DOMAIN = 'unfurl-sampled-sha256-v1\n'

export type HashRange = {
	start: number
	end: number
}

export function usesSampledHash(size: number): boolean {
	return size > SAMPLED_HASH_THRESHOLD
}

// hashRanges 返回参与哈希的字节区间。小文件按 4 MiB 读取块读完整文件；
// 大文件按「第一整块、每个中间块的头/中/尾、最后整块」返回。
export function hashRanges(size: number): HashRange[] {
	if (!Number.isSafeInteger(size) || size < 0) {
		throw new Error('文件大小不合法')
	}
	const ranges: HashRange[] = []
	if (!usesSampledHash(size)) {
		for (let start = 0; start < size; start += HASH_SAMPLE_BLOCK_SIZE) {
			ranges.push({
				start,
				end: Math.min(size, start + HASH_SAMPLE_BLOCK_SIZE),
			})
		}
		return ranges
	}
	const blocks = Math.ceil(size / HASH_SAMPLE_BLOCK_SIZE)
	ranges.push({ start: 0, end: HASH_SAMPLE_BLOCK_SIZE })
	for (let index = 1; index < blocks - 1; index += 1) {
		const start = index * HASH_SAMPLE_BLOCK_SIZE
		ranges.push(
			{ start, end: start + HASH_SAMPLE_SIZE },
			{
				start: start + HASH_SAMPLE_BLOCK_SIZE / 2 - HASH_SAMPLE_SIZE / 2,
				end: start + HASH_SAMPLE_BLOCK_SIZE / 2 + HASH_SAMPLE_SIZE / 2,
			},
			{
				start: start + HASH_SAMPLE_BLOCK_SIZE - HASH_SAMPLE_SIZE,
				end: start + HASH_SAMPLE_BLOCK_SIZE,
			},
		)
	}
	ranges.push({
		start: (blocks - 1) * HASH_SAMPLE_BLOCK_SIZE,
		end: size,
	})
	return ranges
}

export function hashPreamble(size: number): Uint8Array {
	const prefix = new TextEncoder().encode(SAMPLED_HASH_DOMAIN)
	const result = new Uint8Array(prefix.length + 8)
	result.set(prefix)
	new DataView(result.buffer).setBigUint64(prefix.length, BigInt(size), false)
	return result
}

export function hashReadBytes(size: number): number {
	let total = 0
	for (const range of hashRanges(size)) {
		total += range.end - range.start
	}
	return total
}
