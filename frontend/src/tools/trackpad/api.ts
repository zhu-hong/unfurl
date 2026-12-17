import { API_BASE } from '@/config/app'
import { request } from '@/lib/http'
import { isWailsMac } from '@/lib/platform'

export type TrackpadStatus = {
	supported: boolean
	trusted: boolean
	running: boolean
}

// 页面进入和点击「我已授权」时才调用，不在后台定时检查。
export function checkTrackpadPermission(): Promise<TrackpadStatus> {
	return request<TrackpadStatus>(
		'/api/trackpad/check',
		{ method: 'POST' },
		{ silent: true },
	)
}

export function trackpadWebSocketURL(): string {
	return `${API_BASE.replace(/^http/, 'ws')}/api/trackpad/ws`
}

export async function openAccessibilitySettings(): Promise<void> {
	if (!isWailsMac) {
		throw new Error('只在 Unfurl 窗口可用')
	}
	const { OpenAccessibilitySettings } = await import(
		'../../../bindings/local/unfurl/internal/service/trackpadservice'
	)
	await OpenAccessibilitySettings()
}
