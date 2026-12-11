import { API_BASE } from '../../config/app'
import { fetchJSON } from '../../lib/http-core'

export interface SubscriptionSummary {
	id: string
	name: string
	episodeCount?: number
}

const LIST_TIMEOUT_MS = 10_000

let cached: SubscriptionSummary[] | null = null
let pending: Promise<SubscriptionSummary[]> | null = null

/** 有缓存就直接用，没有才请求。播放器标题在打开时用它。 */
export function loadSubscriptions(): Promise<SubscriptionSummary[]> {
	if (cached) return Promise.resolve(cached)
	return refreshSubscriptions()
}

/** 强制重新拉取；成功才更新缓存，失败保留上一次的数据。 */
export function refreshSubscriptions(): Promise<SubscriptionSummary[]> {
	if (!pending) {
		pending = fetchSubscriptions()
			.then((data) => {
				cached = data
				return data
			})
			.finally(() => {
				pending = null
			})
	}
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
