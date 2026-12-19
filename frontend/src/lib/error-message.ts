// errorMessage 取可直接展示的错误文案，兼容 Wails 绑定抛出的字符串。
export function errorMessage(cause: unknown): string {
	if (cause instanceof Error && cause.message.trim() !== '') {
		return cause.message
	}
	if (typeof cause === 'string' && cause.trim() !== '') {
		return cause
	}
	return '操作失败'
}
