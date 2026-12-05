import { request } from '@/lib/http'

export type Stats = {
	segments: number
	kept: number
	dropped: number
	sourceDuration: number
	keptDuration: number
	warnings: string[]
}

export type AnalyseResult = {
	playUrl: string
	stats: Stats
}

// analyse 让服务端过滤播放列表。返回的 playUrl 把源地址带在查询参数里，
// 所以不需要在服务端保留会话。失败由页面就地展示，不弹 toast。
export function analyse(url: string): Promise<AnalyseResult> {
	return request<AnalyseResult>(
		`/api/bf/adblock/analyze?url=${encodeURIComponent(url)}`,
		undefined,
		{ silent: true },
	)
}

// openInIINA 没有可就地展示错误的位置，失败仍交给 request 弹 toast。
export function openInIINA(url: string): Promise<void> {
	return request<void>('/api/bf/adblock/open', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ url }),
	})
}
