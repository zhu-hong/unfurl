// 请求超时、错误信封和 JSON 解析的公共实现。这里不依赖 React 和 toast：
// 应用侧由 lib/http.ts 负责弹提示，播放器页面自己决定怎么展示。

export const DEFAULT_TIMEOUT_MS = 35_000

// 服务端失败响应的统一信封，见 docs/superpowers/specs 的响应协议。
export type ErrorPayload = {
	error?: { code?: string; message?: string }
}

export type HttpErrorMessages = {
	// 请求超时。
	timeout?: string
	// 网络层失败，例如连不上、跨域被拒。
	network?: string
	// 非 2xx 且响应里没有可用的错误信封时的文案。
	status?: (status: number) => string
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

const DEFAULT_MESSAGES: Required<HttpErrorMessages> = {
	timeout: '请求超时',
	network: '网络请求失败',
	status: (status) => `请求失败（HTTP ${status}）`,
}

export interface FetchJSONOptions {
	timeoutMs?: number
	messages?: HttpErrorMessages
}

// fetchJSON 按响应协议处理超时、错误信封和 Content-Type，成功时返回业务对象
// 本身；204 返回 undefined，调用方不用自己判空响应。
export async function fetchJSON<T>(
	url: string,
	init: RequestInit = {},
	options: FetchJSONOptions = {},
): Promise<T> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
	const messages = { ...DEFAULT_MESSAGES, ...options.messages }
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeoutMs)

	let response: Response
	try {
		response = await fetch(url, { ...init, signal: controller.signal })
	} catch (cause) {
		if (controller.signal.aborted) {
			console.warn(`请求超时（${timeoutMs}ms）：${url}`, cause)
			throw new ApiError('timeout', messages.timeout)
		}
		console.error(`网络请求失败：${url}`, cause)
		throw new ApiError('network_error', messages.network)
	} finally {
		clearTimeout(timer)
	}

	if (!response.ok) {
		let payload: ErrorPayload | undefined
		try {
			payload = (await response.json()) as ErrorPayload
		} catch (cause) {
			console.error(`错误响应不是合法 JSON：${url}`, cause)
			payload = undefined
		}
		if (payload?.error) {
			throw new ApiError(
				payload.error.code || 'unknown_error',
				payload.error.message || messages.status(response.status),
				response.status,
			)
		}
		throw new ApiError(
			'protocol_error',
			messages.status(response.status),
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

	try {
		return (await response.json()) as T
	} catch (cause) {
		console.error(`响应不是合法 JSON：${url}`, cause)
		throw new ApiError(
			'protocol_error',
			`响应不是合法 JSON（HTTP ${response.status}）`,
			response.status,
		)
	}
}
