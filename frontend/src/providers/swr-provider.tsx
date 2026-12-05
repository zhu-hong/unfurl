import type { ReactNode } from 'react'
import { SWRConfig } from 'swr'
import { fetcher } from '@/lib/http'

// 页面状态一律走 SWR，fetcher 和默认行为只在这里配一次。
export function SWRProvider({ children }: { children: ReactNode }) {
	return (
		<SWRConfig
			value={{
				fetcher,
				// request 已经弹过 error toast，自动重试只会重复提示。
				shouldRetryOnError: false,
				// 窗口重获焦点不重新拉取，避免后台请求和加载态闪烁。
				revalidateOnFocus: false,
				// 切换 key 时保留上一次数据，减少骨架屏闪烁。
				keepPreviousData: true,
			}}
		>
			{children}
		</SWRConfig>
	)
}
