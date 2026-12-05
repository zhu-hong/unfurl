import { API_BASE } from '@/config/app'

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

type ErrorPayload = {
	error?: {
		code?: string
		message?: string
	}
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	let response: Response
	try {
		response = await fetch(API_BASE + path, init)
	} catch {
		throw new Error('无法连接本机服务，请确认 Unfurl 正在运行')
	}

	if (!response.ok) {
		let payload: ErrorPayload = {}
		try {
			payload = (await response.json()) as ErrorPayload
		} catch {
			// The body was not JSON; fall back to the status code.
		}
		throw new Error(
			payload.error?.message ?? `请求失败（HTTP ${response.status}）`,
		)
	}

	if (response.status === 204) {
		return undefined as T
	}
	return (await response.json()) as T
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
