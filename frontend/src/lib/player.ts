import { request } from '@/lib/http'

// openInIINA 复用 adblock 的 open 端点：服务端校验 http(s) 后交给平台播放器。
// 失败由 request 默认弹 toast，调用方只补控制台痕迹。
export function openInIINA(url: string): Promise<void> {
	return request<void>('/api/bf/adblock/open', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ url }),
	})
}
