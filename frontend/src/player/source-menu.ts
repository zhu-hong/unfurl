import { API_BASE } from '../config/app'
import { injectShadowStyle } from './shadow-style'
import sourceMenuStyles from './source-menu.css?inline'

interface MediaMenuElement extends HTMLElement {
	open: boolean
}

interface Subscription {
	id: string
	name: string
}

interface SourceItem {
	key: string
	name: string
	url: string
	fixed?: boolean
}

export interface SourceMenuOptions {
	getCurrentURL: () => string
	onSelect: (url: string) => Promise<void>
}

const TRIGGER_ID = 'unfurl-source-trigger'
const MENU_ID = 'unfurl-source-menu'
const IPTV_NAME = 'IPTV'
const IPTV_URL = 'http://192.168.2.100:1905/interface.m3u'
/** 超过这个订阅数才显示过滤框；固定 IPTV 不算订阅。 */
const FILTER_MIN_SUBSCRIPTIONS = 20
const LIST_TIMEOUT_MS = 10_000

function subscriptionURL(id: string): string {
	return `${API_BASE}/api/bf/subscriptions/${encodeURIComponent(id)}/playlist.m3u?inline=1`
}

async function fetchSubscriptions(): Promise<SourceItem[]> {
	const controller = new AbortController()
	const timer = window.setTimeout(() => controller.abort(), LIST_TIMEOUT_MS)

	try {
		let response: Response
		try {
			response = await fetch(`${API_BASE}/api/bf/subscriptions`, {
				headers: { Accept: 'application/json' },
				signal: controller.signal,
			})
		} catch (cause) {
			const message = controller.signal.aborted
				? '订阅列表加载超时'
				: '订阅列表请求失败'
			throw new Error(message, { cause })
		}

		if (!response.ok) {
			let message = `订阅列表请求失败（HTTP ${response.status}）`
			try {
				const body = (await response.json()) as {
					error?: { message?: string }
				}
				if (body.error?.message) message = body.error.message
			} catch (cause) {
				console.warn('读取订阅列表错误响应失败', cause)
			}
			throw new Error(message)
		}

		let data: Subscription[]
		try {
			data = (await response.json()) as Subscription[]
		} catch (cause) {
			throw new Error('订阅列表返回的不是有效 JSON', { cause })
		}

		return data.map((subscription) => ({
			key: `sub:${subscription.id}`,
			name: subscription.name,
			url: subscriptionURL(subscription.id),
		}))
	} finally {
		window.clearTimeout(timer)
	}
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
	list.setAttribute('role', 'list')

	const form = document.createElement('form')
	form.className = 'unfurl-source-manual'
	const manualInput = document.createElement('input')
	manualInput.type = 'text'
	manualInput.inputMode = 'url'
	manualInput.id = 'unfurl-source-url'
	manualInput.name = 'source-url'
	manualInput.className = 'unfurl-source-input'
	manualInput.placeholder = '粘贴播放地址'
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
		row.setAttribute('role', 'listitem')

		const name = document.createElement('span')
		name.className = 'unfurl-source-name'
		name.textContent = item.name

		const check = document.createElement('media-icon')
		check.setAttribute('family', 'neutral')
		check.setAttribute('name', 'check')
		check.className = 'unfurl-source-check'

		row.append(name, check)
		row.addEventListener('click', () => {
			if (switching) return
			void selectSource(item.url, item.name)
		})
		rows.set(item.key, row)
		return row
	}

	const iptvRow = createRow({
		key: 'iptv',
		name: IPTV_NAME,
		url: IPTV_URL,
		fixed: true,
	})
	list.append(iptvRow)

	function findName(url: string): string {
		if (url === IPTV_URL) return IPTV_NAME
		const match = subscriptions.find((item) => item.url === url)
		if (match) return match.name
		return url ? '自定义地址' : '未加载'
	}

	function refreshCurrent(): void {
		const currentURL = options.getCurrentURL()
		headerCurrent.textContent = `当前：${findName(currentURL)}`
		for (const [key, row] of rows) {
			const item =
				key === 'iptv'
					? { url: IPTV_URL }
					: subscriptions.find((candidate) => candidate.key === key)
			const current = item?.url === currentURL
			row.setAttribute('aria-current', String(current))
		}
	}

	function renderList(): void {
		const keyword = filter.value.trim().toLowerCase()
		for (const [key, row] of rows) {
			if (key === 'iptv') {
				row.hidden = false
				continue
			}
			const item = subscriptions.find((candidate) => candidate.key === key)
			row.hidden = Boolean(
				item && keyword && !item.name.toLowerCase().includes(keyword),
			)
		}
	}

	function buildSubscriptionRows(): void {
		for (const item of subscriptions) {
			if (rows.has(item.key)) continue
			list.append(createRow(item))
		}
		filter.hidden = subscriptions.length <= FILTER_MIN_SUBSCRIPTIONS
		renderList()
		refreshCurrent()
	}

	async function loadSubscriptions(): Promise<void> {
		if (subscriptionsLoaded || subscriptionsLoading) return
		subscriptionsLoading = true
		filter.hidden = true
		setStatus('正在加载订阅…')
		try {
			subscriptions = await fetchSubscriptions()
			subscriptionsLoaded = true
			setStatus('')
			buildSubscriptionRows()
		} catch (cause) {
			console.error('加载订阅列表失败', cause)
			const message = cause instanceof Error ? cause.message : '未知错误'
			setStatusError(message)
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
		void loadSubscriptions()
	})

	filter.addEventListener('input', renderList)
	statusRetry.addEventListener('click', () => {
		if (!subscriptionsLoading) void loadSubscriptions()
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
