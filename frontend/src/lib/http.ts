import { API_BASE } from '@/config/app'

const REQUEST_TIMEOUT_MS = 35_000

type ErrorPayload = {
	error?: { code?: string; message?: string }
}

// ApiError is the one error type every endpoint call can throw. code is the
// stable branch key from the response protocol; message is safe to show.
export class ApiError extends Error {
	readonly code: string
	readonly status?: number

	constructor(code: string, message: string, status?: number) {
		super(message)
		this.name = 'ApiError'
		this.code = code
		this.status = status
	}
}

// request calls a JSON endpoint. It owns the timeout, the error envelope and
// the content-type check, so callers only see data or an ApiError.
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

	let response: Response
	try {
		response = await fetch(API_BASE + path, {
			...init,
			signal: controller.signal,
		})
	} catch {
		if (controller.signal.aborted) {
			throw new ApiError('timeout', '请求超时')
		}
		throw new ApiError(
			'network_error',
			'无法连接本机服务，请确认 Unfurl 正在运行',
		)
	} finally {
		clearTimeout(timer)
	}

	if (!response.ok) {
		let payload: ErrorPayload | undefined
		try {
			payload = (await response.json()) as ErrorPayload
		} catch {
			payload = undefined
		}
		if (payload?.error) {
			throw new ApiError(
				payload.error.code || 'unknown_error',
				payload.error.message || `请求失败（HTTP ${response.status}）`,
				response.status,
			)
		}
		throw new ApiError(
			'protocol_error',
			`请求失败（HTTP ${response.status}）`,
			response.status,
		)
	}

	if (response.status === 204) {
		return undefined as T
	}

	const contentType = response.headers.get('Content-Type') ?? ''
	if (!contentType.includes('application/json')) {
		throw new ApiError(
			'protocol_error',
			`响应不是 JSON（HTTP ${response.status}）`,
			response.status,
		)
	}
	return (await response.json()) as T
}
