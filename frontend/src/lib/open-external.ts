import { toast } from '@/components/ui/toast'

// 外链工具的统一打开方式：Wails 窗口里交给系统浏览器，普通浏览器开新标签页。
// 侧边栏和命令面板都走这里，避免两边行为不一致。
export async function openExternal(url: string, name: string) {
	try {
		if (hasWails) {
			const { Browser } = await import('@wailsio/runtime')
			await Browser.OpenURL(url)
			return
		}
		window.open(url, '_blank', 'noopener,noreferrer')
	} catch (cause) {
		console.error(`打开 ${name} 失败`, cause)
		toast.add({ type: 'error', title: `打开 ${name} 失败` })
	}
}
