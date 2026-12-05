import { API_BASE } from '@/config/app'
import { request } from '@/lib/http'

export type Subscription = {
	id: string
	name: string
	url: string
	episodeCount: number
	createdAt: string
	updatedAt: string
}

const BASE = '/api/fengbao/subscriptions'

// listSubscriptions 由 SWR 调用，错误在页面里就地展示，不再弹 toast。
export function listSubscriptions(): Promise<Subscription[]> {
	return request<Subscription[]>(BASE, undefined, { silent: true })
}

// addSubscription 的错误显示在添加表单下方。
export function addSubscription(url: string): Promise<Subscription> {
	return request<Subscription>(
		BASE,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ url }),
		},
		{ silent: true },
	)
}

// updateSubscription 的错误显示在编辑对话框里。
export function updateSubscription(
	id: string,
	input: { name?: string; url?: string },
): Promise<Subscription> {
	return request<Subscription>(
		`${BASE}/${encodeURIComponent(id)}`,
		{
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input),
		},
		{ silent: true },
	)
}

export function deleteSubscription(id: string): Promise<void> {
	return request<void>(`${BASE}/${encodeURIComponent(id)}`, {
		method: 'DELETE',
	})
}

// saveSubscription 只在 Wails 里调用：服务端弹原生保存对话框并写文件。
// 普通浏览器直接用 playlistUrl 打开下载链接，不走这个端点。
export function saveSubscription(id: string): Promise<{ path: string }> {
	return request<{ path: string }>(
		`${BASE}/${encodeURIComponent(id)}/save`,
		{ method: 'POST' },
		{ timeoutMs: 5 * 60_000 },
	)
}

export function refreshSubscription(id: string): Promise<Subscription> {
	return request<Subscription>(`${BASE}/${encodeURIComponent(id)}/refresh`, {
		method: 'POST',
	})
}

// playlistUrl 固定指向 m3u 数据流。浏览器按 Content-Disposition 保存；
// 它也能直接填进播放器当订阅源。
export function playlistUrl(id: string): string {
	return `${API_BASE}${BASE}/${encodeURIComponent(id)}/playlist.m3u`
}
