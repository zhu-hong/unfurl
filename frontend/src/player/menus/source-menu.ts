import { API_BASE } from '../../config/app'
import { IPTV_PLAYLIST_URL } from '../../config/iptv'
import { subscriptionIDFromPlaylistURL } from '../data/subscription-url'
import {
	loadSubscriptions as loadSubscriptionList,
	refreshSubscriptions as refreshSubscriptionList,
} from '../data/subscriptions'
import { injectShadowStyle } from '../shared/shadow-style'
import sourceMenuStyles from './source-menu.css?inline'

interface MediaMenuElement extends HTMLElement {
	open: boolean
}

interface SourceItem {
	key: string
	name: string
	url: string
	episodeCount?: number
}

export interface SourceMenuOptions {
	getCurrentURL: () => string
	onSelect: (url: string) => Promise<void>
}

const TRIGGER_ID = 'unfurl-source-trigger'
const MENU_ID = 'unfurl-source-menu'
const IPTV_NAME = 'IPTV'
/** 超过这个订阅数才显示过滤框；固定 IPTV 不算订阅。 */
const FILTER_MIN_SUBSCRIPTIONS = 20

function subscriptionURL(id: string): string {
	return `${API_BASE}/api/bf/subscriptions/${encodeURIComponent(id)}/playlist.m3u?inline=1`
}

/**
 * 在 Neutral 的控制条右侧挂一个播放列表菜单。订阅列表在第一次打开时
 * 才拉取；IPTV 是固定项，手动地址走同一套切换流程。
 *
 * 列表项用普通 button 而不是 media-menu-item：v10 的菜单项被激活后会
 * 立即关闭，而切换地址要先异步解析播放列表，失败时还得把错误留在菜单里。
 */
export function mountSourceMenu(
	root: ShadowRoot,
	options: SourceMenuOptions,
): void {
	const controlsEnd = root.querySelector<HTMLElement>('.video-controls-end')
	if (!controlsEnd) {
		console.warn('找不到播放器控制条，播放列表菜单未挂载')
		return
	}

	root.querySelector(`#${TRIGGER_ID}`)?.remove()
	root.querySelector(`#${MENU_ID}`)?.remove()
	injectShadowStyle(root, 'data-source-menu', sourceMenuStyles)

	const trigger = document.createElement('button')
	trigger.type = 'button'
	trigger.id = TRIGGER_ID
	trigger.className = 'media-button unfurl-source-trigger'
	trigger.setAttribute('commandfor', MENU_ID)
	trigger.setAttribute('aria-haspopup', 'menu')
	trigger.setAttribute('aria-label', '切换播放列表')
	trigger.title = '切换播放列表'
	trigger.innerHTML = `
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M4 6h12M4 11h8M4 16h5" />
			<path d="m15 12 4 3-4 3v-6Z" fill="currentColor" stroke="none" />
		</svg>
	`

	const menu = document.createElement('media-menu') as MediaMenuElement
	menu.id = MENU_ID
	menu.className =
		'media-popup media-popup-surface media-menu-popup media-menu-resizable-popup unfurl-source-menu'
	menu.setAttribute('side', 'top')
	menu.setAttribute('align', 'end')

	const content = document.createElement('media-menu-content')
	content.className = 'media-menu-content unfurl-source-content'

	const header = document.createElement('div')
	header.className = 'unfurl-source-header'
	const headerTitle = document.createElement('span')
	headerTitle.className = 'unfurl-source-title'
	headerTitle.textContent = '播放列表'
	const headerCurrent = document.createElement('span')
	headerCurrent.className = 'unfurl-source-current'
	header.append(headerTitle, headerCurrent)

	const filter = document.createElement('input')
	filter.type = 'search'
	filter.id = 'unfurl-source-filter'
	filter.name = 'source-filter'
	filter.className = 'unfurl-source-filter'
	filter.placeholder = '过滤订阅'
	filter.setAttribute('aria-label', '过滤订阅')
	filter.autocomplete = 'off'
	filter.spellcheck = false
	filter.hidden = true

	const status = document.createElement('div')
	status.className = 'unfurl-source-status'
	status.hidden = true
	const statusText = document.createElement('span')
	statusText.className = 'unfurl-source-status-text'
	const statusRetry = document.createElement('button')
	statusRetry.type = 'button'
	statusRetry.className = 'unfurl-source-retry'
	statusRetry.textContent = '重试'
	statusRetry.hidden = true
	status.append(statusText, statusRetry)

	const list = document.createElement('div')
	list.className = 'unfurl-source-list'

	const form = document.createElement('form')
	form.className = 'unfurl-source-manual'
	const manualInput = document.createElement('input')
	manualInput.type = 'text'
	manualInput.inputMode = 'url'
	manualInput.id = 'unfurl-source-url'
	manualInput.name = 'source-url'
	manualInput.className = 'unfurl-source-input'
	manualInput.placeholder = '播放地址'
	manualInput.setAttribute('aria-label', '播放地址')
	manualInput.autocomplete = 'off'
	manualInput.spellcheck = false
	const loadButton = document.createElement('button')
	loadButton.type = 'submit'
	loadButton.className = 'unfurl-source-load'
	loadButton.textContent = '加载'
	form.append(manualInput, loadButton)

	const error = document.createElement('p')
	error.className = 'unfurl-source-error'
	error.hidden = true

	// v10 的 media-menu-content 会被它自己的 flex/overflow 规则接管，列表和
	// 输入框放直接子级里会被压住。这里再包一层，由 body 控制固定头和可滚动列表。
	const body = document.createElement('div')
	body.className = 'unfurl-source-body'
	body.append(header, filter, status, list, form, error)
	content.append(body)
	menu.append(content)
	controlsEnd.prepend(menu)
	controlsEnd.prepend(trigger)

	const rows = new Map<string, HTMLButtonElement>()
	const items = new Map<string, SourceItem>()
	let subscriptions: SourceItem[] = []
	let subscriptionsLoaded = false
	let subscriptionsLoading = false
	let switching = false

	function setStatus(message: string): void {
		statusText.textContent = message
		statusRetry.hidden = true
		status.hidden = message === ''
	}

	function setStatusError(message: string): void {
		statusText.textContent = message
		statusRetry.hidden = false
		status.hidden = false
	}

	function clearError(): void {
		error.hidden = true
		error.textContent = ''
	}

	function showError(message: string): void {
		error.textContent = message
		error.hidden = false
	}

	function setBusy(value: boolean): void {
		for (const row of rows.values()) row.disabled = value
		filter.disabled = value
		manualInput.disabled = value
		loadButton.disabled = value
		loadButton.textContent = value ? '加载中…' : '加载'
	}

	function createRow(item: SourceItem): HTMLButtonElement {
		const row = document.createElement('button')
		row.type = 'button'
		row.className = 'unfurl-source-item'
		row.dataset.sourceKey = item.key
		row.dataset.sourceUrl = item.url
		row.title = item.name

		const name = document.createElement('span')
		name.className = 'unfurl-source-name'
		name.textContent = item.name

		const check = document.createElement('media-icon')
		check.setAttribute('family', 'neutral')
		check.setAttribute('name', 'check')
		check.className = 'unfurl-source-check'

		row.append(name)
		if (item.episodeCount) {
			const count = document.createElement('span')
			count.className = 'unfurl-source-count'
			count.textContent = `${item.episodeCount} 集`
			row.append(count)
		}
		row.append(check)
		row.addEventListener('click', () => {
			if (switching) return
			void selectSource(item.url, item.name)
		})
		rows.set(item.key, row)
		items.set(item.key, item)
		return row
	}

	const iptvRow = createRow({
		key: 'iptv',
		name: IPTV_NAME,
		url: IPTV_PLAYLIST_URL,
	})
	list.append(iptvRow)

	function looksLikeSubscriptionPlaylist(raw: string): boolean {
		try {
			return subscriptionIDFromPlaylistURL(new URL(raw, location.href)) !== null
		} catch (error) {
			console.warn('播放列表地址无法解析', raw, error)
			return false
		}
	}

	function findName(url: string): string {
		if (!url) return '未加载'
		if (url === IPTV_PLAYLIST_URL) return IPTV_NAME

		const match = subscriptions.find((item) => item.url === url)
		if (match) return match.name

		// 是订阅列表但名字还没到：先留空，别闪一下「自定义地址」。
		if (looksLikeSubscriptionPlaylist(url)) return ''
		return '自定义地址'
	}

	function refreshCurrent(): void {
		const currentURL = options.getCurrentURL()
		const name = findName(currentURL)
		headerCurrent.textContent = name ? `当前：${name}` : ''
		headerCurrent.hidden = name === ''
		for (const [key, row] of rows) {
			const current = items.get(key)?.url === currentURL
			row.setAttribute('aria-current', String(current))
		}
	}

	function visibleRows(): HTMLButtonElement[] {
		return [
			...list.querySelectorAll<HTMLButtonElement>(
				'.unfurl-source-item:not([hidden]):not(:disabled)',
			),
		]
	}

	/** 把一行滚到列表中间，和选集菜单的定位方式一致。 */
	function centerInList(row: HTMLElement): void {
		const listRect = list.getBoundingClientRect()
		const rowRect = row.getBoundingClientRect()
		const offset = rowRect.top - listRect.top + list.scrollTop
		list.scrollTop = Math.max(
			0,
			offset - (list.clientHeight - rowRect.height) / 2,
		)
	}

	function renderList(): void {
		const keyword = filter.value.trim().toLowerCase()
		for (const [key, row] of rows) {
			if (key === 'iptv') {
				row.hidden = false
				continue
			}
			const item = items.get(key)
			row.hidden = Boolean(
				item && keyword && !item.name.toLowerCase().includes(keyword),
			)
		}
	}

	/** 用新列表替换订阅行：没变化只刷过滤，变了才重建。 */
	function applySubscriptions(next: SourceItem[]): void {
		const changed =
			next.length !== subscriptions.length ||
			next.some((item, index) => {
				const current = subscriptions[index]
				return (
					!current ||
					item.key !== current.key ||
					item.name !== current.name ||
					item.episodeCount !== current.episodeCount
				)
			})

		subscriptions = next
		filter.hidden = subscriptions.length <= FILTER_MIN_SUBSCRIPTIONS

		if (!changed) {
			renderList()
			refreshCurrent()
			return
		}

		// 重建前记下焦点是否在列表里，避免把正在输入的过滤框顶走。
		const restoreFocus = menu.open && list.contains(root.activeElement)

		for (const [key, row] of rows) {
			if (key === 'iptv') continue
			row.remove()
			rows.delete(key)
			items.delete(key)
		}
		for (const item of subscriptions) list.append(createRow(item))

		renderList()
		refreshCurrent()

		// 重建会丢焦点；焦点原本在列表里就放回当前项，别打断正在输入的过滤框。
		if (menu.open && restoreFocus) {
			const current = list.querySelector<HTMLButtonElement>(
				'.unfurl-source-item[aria-current="true"]',
			)
			const target = current && !current.hidden ? current : visibleRows()[0]
			target?.focus({ preventScroll: true })
		}
	}

	async function syncSubscriptions(): Promise<void> {
		if (subscriptionsLoading) return
		subscriptionsLoading = true
		const firstLoad = !subscriptionsLoaded
		if (firstLoad) {
			filter.hidden = true
			setStatus('正在加载订阅…')
		}

		try {
			// 第一次用缓存（标题可能已经拉过），之后每次打开都重新拉一遍。
			const list = firstLoad
				? await loadSubscriptionList()
				: await refreshSubscriptionList()
			applySubscriptions(
				list.map((subscription) => ({
					key: `sub:${subscription.id}`,
					name: subscription.name,
					url: subscriptionURL(subscription.id),
					episodeCount: subscription.episodeCount,
				})),
			)
			subscriptionsLoaded = true
			setStatus('')
		} catch (cause) {
			console.error('加载订阅列表失败', cause)
			const message = cause instanceof Error ? cause.message : '未知错误'
			setStatusError(
				subscriptionsLoaded ? `订阅列表刷新失败：${message}` : message,
			)
		} finally {
			subscriptionsLoading = false
		}
	}

	async function selectSource(url: string, name?: string): Promise<void> {
		if (switching) return

		const target = url.trim()
		if (!target) {
			showError('请输入播放地址')
			manualInput.focus()
			return
		}

		let parsed: URL
		try {
			parsed = new URL(target, location.href)
		} catch (cause) {
			console.warn('播放地址无法解析', cause)
			showError('播放地址无效')
			return
		}
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			showError('只支持 http 或 https 地址')
			return
		}

		const nextURL = parsed.toString()
		if (nextURL === options.getCurrentURL()) {
			menu.open = false
			clearError()
			return
		}

		switching = true
		clearError()
		setBusy(true)
		setStatus(`正在加载${name ? `「${name}」` : ''}…`)
		try {
			await options.onSelect(nextURL)
			menu.open = false
			manualInput.value = ''
			setStatus('')
			refreshCurrent()
		} catch (cause) {
			const message =
				cause instanceof Error ? cause.message : '切换播放列表失败'
			console.error('切换播放列表失败', cause)
			showError(message)
			setStatus('')
		} finally {
			switching = false
			setBusy(false)
			refreshCurrent()
		}
	}

	trigger.addEventListener('click', () => {
		refreshCurrent()
		void syncSubscriptions()
	})

	// 列表里是普通按钮，v10 的方向键导航只认 media-menu-item，这里自己处理。
	menu.addEventListener(
		'keydown',
		(event) => {
			if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
			const target = event.target as HTMLElement | null
			if (target?.closest('input, textarea, select')) return

			const candidates = visibleRows()
			if (candidates.length === 0) return

			event.preventDefault()
			event.stopPropagation()
			const index = candidates.findIndex((row) => row === root.activeElement)
			const step = event.key === 'ArrowDown' ? 1 : -1
			const next =
				index < 0
					? candidates[step > 0 ? 0 : candidates.length - 1]
					: candidates[
							Math.min(candidates.length - 1, Math.max(0, index + step))
						]
			next?.focus()
		},
		true,
	)

	// 打开时把焦点放到当前项：方向键能直接用，订阅多了也能一眼看到在哪。
	menu.addEventListener('open-change', (event) => {
		const { open } = (event as CustomEvent<{ open: boolean }>).detail
		if (!open) return

		window.requestAnimationFrame(() => {
			window.requestAnimationFrame(() => {
				if (!menu.open) return
				const current = list.querySelector<HTMLButtonElement>(
					'.unfurl-source-item[aria-current="true"]',
				)
				const target = current && !current.hidden ? current : visibleRows()[0]
				if (!target) return
				target.focus({ preventScroll: true })
				centerInList(target)
			})
		})
	})

	filter.addEventListener('input', renderList)
	statusRetry.addEventListener('click', () => {
		if (subscriptionsLoading) return
		void syncSubscriptions()
	})
	// v10 的菜单会监听方向键/回车等按键，输入框需要自己截住，避免被当成菜单导航。
	for (const field of [filter, manualInput]) {
		field.addEventListener('keydown', (event) => event.stopPropagation())
		field.addEventListener('pointerdown', (event) => event.stopPropagation())
	}

	form.addEventListener('submit', (event) => {
		event.preventDefault()
		void selectSource(manualInput.value)
	})

	refreshCurrent()
}
