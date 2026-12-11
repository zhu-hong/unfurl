import { API_BASE } from '../config/app'
import { fetchJSON } from '../lib/http-core'

export interface SubscriptionSummary {
	id: string
	name: string
	episodeCount?: number
}

const LIST_TIMEOUT_MS = 10_000

let pending: Promise<SubscriptionSummary[]> | null = null

/**
 * 订阅列表一个窗口只拉一次：播放列表菜单和标题共用这份数据。
 * 失败时清掉缓存，菜单的重试才会真的重新请求。
 */
export function loadSubscriptions(): Promise<SubscriptionSummary[]> {
	pending ??= fetchSubscriptions().catch((error: unknown) => {
		pending = null
		throw error
	})
	return pending
}

async function fetchSubscriptions(): Promise<SubscriptionSummary[]> {
	const data = await fetchJSON<SubscriptionSummary[]>(
		`${API_BASE}/api/bf/subscriptions`,
		{ headers: { Accept: 'application/json' } },
		{
			timeoutMs: LIST_TIMEOUT_MS,
			messages: {
				timeout: '订阅列表加载超时',
				network: '订阅列表请求失败',
				status: (status) => `订阅列表请求失败（HTTP ${status}）`,
			},
		},
	)
	if (!Array.isArray(data)) {
		throw new Error('订阅列表返回的不是数组')
	}
	return data
}
