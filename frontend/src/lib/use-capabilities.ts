import useSWR from 'swr'
import type { Capabilities } from './capabilities'

// 能力来自服务端，和当前浏览器或窗口的操作系统无关。
export function useCapabilities(): Capabilities | undefined {
	const { data } = useSWR<Capabilities>('/api/capabilities')
	return data
}
