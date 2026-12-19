const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

// formatBytes 按 1024 进制格式化字节数，保留 1 位小数并去掉 .0。
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) {
		return '0 B'
	}
	if (bytes < 1024) {
		return `${Math.round(bytes)} B`
	}
	let value = bytes
	let unit = 0
	while (value >= 1024 && unit < UNITS.length - 1) {
		value /= 1024
		unit += 1
	}
	const digits = value >= 100 ? 0 : 1
	const text = value.toFixed(digits).replace(/\.0$/, '')
	return `${text} ${UNITS[unit]}`
}
