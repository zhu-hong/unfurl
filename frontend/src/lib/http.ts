import { toast } from '@/components/ui/toast'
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

// fail reports an error once and stops the call: the toast is the user-facing
// notice, the thrown ApiError is the control-flow signal for the caller.
function fail(code: string, message: string, status?: number): never {
	toast.add({ type: 'error', title: message })
	throw new ApiError(code, message, status)
}

// request calls a JSON endpoint. It owns the timeout, the error toast, the
// error envelope and the content-type check, so callers only handle success.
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
			fail('timeout', '请求超时')
		}
		fail('network_error', '无法连接本机服务，请确认 Unfurl 正在运行')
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
			fail(
				payload.error.code || 'unknown_error',
				payload.error.message || `请求失败（HTTP ${response.status}）`,
				response.status,
			)
		}
		fail(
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
		fail(
			'protocol_error',
			`响应不是 JSON（HTTP ${response.status}）`,
			response.status,
		)
	}
	return (await response.json()) as T
}
