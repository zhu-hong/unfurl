import { toast } from '@/components/ui/toast'
import { API_BASE } from '@/config/app'

const REQUEST_TIMEOUT_MS = 35_000

type ErrorPayload = {
	error?: { code?: string; message?: string }
}

// RequestOptions 只控制 request 的附带行为，不影响响应本身的解析。
export type RequestOptions = {
	// silent 表示调用方自己就地展示错误，request 不再弹 error toast。
	silent?: boolean
	// timeoutMs 覆盖默认超时；Wails 的保存对话框可能要让用户选很久。
	timeoutMs?: number
}

// ApiError 是所有端点调用唯一会抛的错误类型。code 是响应协议里的稳定分支键，
// message 保证可以直接展示。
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

// fail 只报一次错并中断调用：toast 面向用户，抛出的 ApiError 是调用方的控制流信号。
function fail(
	code: string,
	message: string,
	status?: number,
	silent = false,
): never {
	if (!silent) {
		toast.add({ type: 'error', title: message })
	}
	throw new ApiError(code, message, status)
}

// request 调用 JSON 端点。超时、错误 toast、错误信封和 Content-Type 检查都在
// 这里处理，调用方只关心成功值。
export async function request<T>(
	path: string,
	init?: RequestInit,
	options?: RequestOptions,
): Promise<T> {
	const silent = options?.silent ?? false
	const controller = new AbortController()
	const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS
	const timer = setTimeout(() => controller.abort(), timeoutMs)

	let response: Response
	try {
		response = await fetch(API_BASE + path, {
			...init,
			signal: controller.signal,
		})
	} catch (cause) {
		if (controller.signal.aborted) {
			console.warn(`请求超时（${timeoutMs}ms）：${path}`, cause)
			fail('timeout', '请求超时', undefined, silent)
		}
		console.error(`网络请求失败：${path}`, cause)
		fail(
			'network_error',
			'无法连接本机服务，请确认 Unfurl 正在运行',
			undefined,
			silent,
		)
	} finally {
		clearTimeout(timer)
	}

	if (!response.ok) {
		let payload: ErrorPayload | undefined
		try {
			payload = (await response.json()) as ErrorPayload
		} catch (cause) {
			console.error(`错误响应不是合法 JSON：${path}`, cause)
			payload = undefined
		}
		if (payload?.error) {
			fail(
				payload.error.code || 'unknown_error',
				payload.error.message || `请求失败（HTTP ${response.status}）`,
				response.status,
				silent,
			)
		}
		fail(
			'protocol_error',
			`请求失败（HTTP ${response.status}）`,
			response.status,
			silent,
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
			silent,
		)
	}
	return (await response.json()) as T
}

// fetcher 是 SWR 的默认请求函数，页面把接口路径当 key 传给 useSWR 即可。
export function fetcher<T>(path: string): Promise<T> {
	return request<T>(path)
}
