// 消息和系统提示只留在本次运行的内存里，条数上限防止长会话无限增长。
export const CHAT_ENTRY_LIMIT = 200

// appendCapped 只保留最近 limit 条，入参不变。
export function appendCapped<T>(
	list: readonly T[],
	item: T,
	limit: number,
): T[] {
	return [...list, item].slice(-limit)
}
