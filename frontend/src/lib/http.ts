import { toast } from '@/components/ui/toast'
import { API_BASE } from '@/config/app'
import {
	ApiError,
	type BlobUploadOptions,
	DEFAULT_TIMEOUT_MS,
	fetchJSON,
	putBlob,
} from './http-core'

export { ApiError }

const APP_MESSAGES = {
	timeout: '请求超时',
	network: '无法连接本机服务，请确认 Unfurl 正在运行',
}

// RequestOptions 只控制 request 的附带行为，不影响响应本身的解析。
export type RequestOptions = {
	// silent 表示调用方自己就地展示错误，request 不再弹 error toast。
	silent?: boolean
	// timeoutMs 覆盖默认超时；Wails 的保存对话框可能要让用户选很久。
	timeoutMs?: number
	// signal 让调用方取消请求；取消了就别再弹 toast。
	signal?: AbortSignal
}

// request 调用 JSON 端点。超时、错误 toast、错误信封和 Content-Type 检查都按
// 响应协议处理，调用方只关心成功值。
export async function request<T>(
	path: string,
	init?: RequestInit,
	options?: RequestOptions,
): Promise<T> {
	const silent = options?.silent ?? false

	try {
		return await fetchJSON<T>(API_BASE + path, init, {
			timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
			messages: APP_MESSAGES,
			signal: options?.signal,
		})
	} catch (error) {
		if (!silent && error instanceof ApiError) {
			toast.add({ type: 'error', title: error.message })
		}
		throw error
	}
}

// fetcher 是 SWR 的默认请求函数，页面把接口路径当 key 传给 useSWR 即可。
export function fetcher<T>(path: string): Promise<T> {
	return request<T>(path)
}

// putUploadBlob 上传一个分片到本服务的相对路径。失败由上传任务就地展示，
// 这里不弹 toast，也不包装错误。
export function putUploadBlob(
	path: string,
	blob: Blob,
	options?: BlobUploadOptions,
): Promise<void> {
	return putBlob(API_BASE + path, blob, options)
}
