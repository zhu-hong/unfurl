/** 查询页面里必须存在的元素，缺了直接报错，免得后面静默坏掉。 */
export function mustQuery<T extends Element>(selector: string): T {
	const element = document.querySelector<T>(selector)
	if (!element) throw new Error(`播放器页面缺少 ${selector}`)
	return element
}
