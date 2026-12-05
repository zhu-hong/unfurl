import { API_BASE } from '@/config/app'

export type Stats = {
	segments: number
	kept: number
	dropped: number
	sourceDuration: number
	keptDuration: number
	warnings: string[]
}

export type SessionResult = {
	id: string
	playUrl: string
	stats: Stats
}

type ErrorPayload = {
	error?: {
		code?: string
		message?: string
	}
}

async function postJSON<T>(path: string, body: unknown): Promise<T> {
	let response: Response
	try {
		response = await fetch(API_BASE + path, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		})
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

export function createSession(url: string): Promise<SessionResult> {
	return postJSON<SessionResult>('/api/hls/sessions', { url })
}

export function openInIINA(url: string): Promise<void> {
	return postJSON<void>('/api/hls/open', { url })
}
