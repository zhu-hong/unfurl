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

// analyse asks the service to filter the playlist. The returned playUrl carries
// the source address in its query, so no session has to be kept.
export function analyse(url: string): Promise<AnalyseResult> {
	return request<AnalyseResult>(
		`/api/fengbao/analyze?url=${encodeURIComponent(url)}`,
	)
}

export function openInIINA(url: string): Promise<void> {
	return request<void>('/api/fengbao/open', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ url }),
	})
}
