import { API_BASE } from '../../config/app'
import { IPTV_PLAYLIST_URL } from '../../config/iptv'
import { loadSubscriptions as loadSubscriptionList } from '../data/subscriptions'
import { injectShadowStyle } from '../shared/shadow-style'
import { describeSourceURL } from '../ui/title'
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
	/** 和页面标题同源的来源名；拿不到时回退到 URL 解析。 */
	getCurrentLabel?: () => string
	onSelect: (url: string) => Promise<void>
}

export type SourceMenuMode = 'controls' | 'settings'

export interface SourceMenuHandle {
	setMode(mode: SourceMenuMode): void
}

const CONTROLS_TRIGGER_ID = 'unfurl-source-trigger'
const CONTROLS_MENU_ID = 'unfurl-source-menu'
const SETTINGS_ITEM_ID = 'unfurl-source-settings-item'
const SETTINGS_SUBMENU_ID = 'unfurl-source-submenu'
const IPTV_NAME = 'IPTV'
/** 超过这个订阅数才显示过滤框；固定 IPTV 不算订阅。 */
const FILTER_MIN_SUBSCRIPTIONS = 50

const PLAYLIST_ICON = `
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M4 6h12M4 11h8M4 16h5" />
		<path d="m15 12 4 3-4 3v-6Z" fill="currentColor" stroke="none" />
	</svg>
`

function subscriptionURL(id: string): string {
	return `${API_BASE}/api/bf/subscriptions/${encodeURIComponent(id)}/playlist.m3u?inline=1`
}

/**
 * 播放列表菜单。没有分集时挂在控制条右侧；有分集时收进设置菜单，
 * 作为「播放列表」二级菜单，控制栏只留选集入口。
 *
 * 列表项用普通 button 而不是 media-menu-item：v10 的菜单项被激活后会
 * 立即关闭，而切换地址要先异步解析播放列表，失败时还得把错误留在菜单里。
 */
export function mountSourceMenu(
	root: ShadowRoot,
	options: SourceMenuOptions,
): SourceMenuHandle {
	const controlsEnd = root.querySelector<HTMLElement>('.video-controls-end')
	if (!controlsEnd) {
		console.warn('找不到播放器控制条，播放列表菜单未挂载')
		return { setMode: () => {} }
	}
	const controlsBar = controlsEnd

	for (const id of [
		CONTROLS_TRIGGER_ID,
		CONTROLS_MENU_ID,
		SETTINGS_ITEM_ID,
		SETTINGS_SUBMENU_ID,
	]) {
		root.querySelector(`#${CSS.escape(id)}`)?.remove()
	}
	injectShadowStyle(root, 'data-source-menu', sourceMenuStyles)

	const filter = document.createElement('input')
	filter.type = 'search'
	filter.id = 'unfurl-source-filter'
	filter.name = 'source-filter'
	filter.className = 'unfurl-source-filter'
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
	// 输入框放直接子级里会被压住。这里再包一层，由 body 控制可滚动列表和底部输入。
	const body = document.createElement('div')
	body.className = 'unfurl-source-body'
	body.append(filter, status, list, form, error)

	const rows = new Map<string, HTMLButtonElement>()
	const items = new Map<string, SourceItem>()
	let subscriptions: SourceItem[] = []
	let subscriptionsLoaded = false
	let subscriptionsLoading = false
	let switching = false

	let mode: SourceMenuMode = 'controls'
	let controls: { trigger: HTMLButtonElement; menu: MediaMenuElement } | null =
		null
	let settings: {
		popup: MediaMenuElement
		item: HTMLElement
		submenu: HTMLElement
		hint: HTMLElement
		onOpen: (event: Event) => void
	} | null = null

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

	function isOpen(): boolean {
		if (mode === 'controls') return controls?.menu.open ?? false
		if (!settings) return false
		return settings.popup.open && !settings.submenu.hidden
	}

	function closeMenu(): void {
		if (mode === 'controls') {
			if (controls) controls.menu.open = false
			return
		}
		if (settings) settings.popup.open = false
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

	function currentSourceName(): string {
		const label = options.getCurrentLabel?.().trim()
		if (label) return label

		const currentURL = options.getCurrentURL()
		if (!currentURL) return ''
		try {
			const { label: parsedLabel, subscriptionID } = describeSourceURL(
				new URL(currentURL, location.href),
			)
			if (subscriptionID) {
				const item = items.get(`sub:${subscriptionID}`)
				return item?.name ?? parsedLabel
			}
			return parsedLabel
		} catch (cause) {
			console.warn('播放源地址无法解析，标题回退到原地址', currentURL, cause)
			return currentURL
		}
	}

	function refreshCurrent(): void {
		const currentURL = options.getCurrentURL()
		for (const [key, row] of rows) {
			row.setAttribute(
				'aria-current',
				String(items.get(key)?.url === currentURL),
			)
		}
		if (settings) settings.hint.textContent = currentSourceName()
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
		const restoreFocus = isOpen() && list.contains(root.activeElement)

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
		if (isOpen() && restoreFocus) {
			const current = list.querySelector<HTMLButtonElement>(
				'.unfurl-source-item[aria-current="true"]',
			)
			const target = current && !current.hidden ? current : visibleRows()[0]
			target?.focus({ preventScroll: true })
		}
	}

	async function syncSubscriptions(): Promise<void> {
		// 订阅列表整次播放只拉一次；失败后允许重试，成功后就只用内存里的。
		if (subscriptionsLoading || subscriptionsLoaded) return
		subscriptionsLoading = true
		filter.hidden = true
		setStatus('正在加载订阅…')

		try {
			const list = await loadSubscriptionList()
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
			closeMenu()
			clearError()
			return
		}

		switching = true
		clearError()
		setBusy(true)
		// 切换后可能从设置子菜单回到控制条，先记住当前挂在哪个弹层上，
		// 成功后再关它；closeMenu() 到那时可能已经指向新模式的菜单。
		const menuToClose = mode === 'controls' ? controls?.menu : settings?.popup
		setStatus(`正在加载${name ? `「${name}」` : ''}…`)
		try {
			await options.onSelect(nextURL)
			if (menuToClose) menuToClose.open = false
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

	/**
	 * 打开后把焦点放到当前项。控制条菜单由 open-change 触发；设置子菜单
	 * 由入口项点击触发，子菜单的 hidden 要等 v10 完成切换，所以重试几帧。
	 */
	function focusCurrent(): void {
		let attempts = 0
		const attempt = () => {
			attempts += 1
			if (isOpen()) {
				const current = list.querySelector<HTMLButtonElement>(
					'.unfurl-source-item[aria-current="true"]',
				)
				const target = current && !current.hidden ? current : visibleRows()[0]
				if (!target) return
				target.focus({ preventScroll: true })
				centerInList(target)
				return
			}
			if (attempts < 12) window.requestAnimationFrame(attempt)
		}
		window.requestAnimationFrame(attempt)
	}

	// 列表里是普通按钮，v10 的方向键导航只认 media-menu-item，这里自己处理。
	function onArrowKeydown(event: KeyboardEvent): void {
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
				: candidates[Math.min(candidates.length - 1, Math.max(0, index + step))]
		next?.focus()
	}

	let keydownTarget: HTMLElement | null = null

	function attachKeydown(target: HTMLElement): void {
		detachKeydown()
		target.addEventListener('keydown', onArrowKeydown, true)
		keydownTarget = target
	}

	function detachKeydown(): void {
		if (!keydownTarget) return
		keydownTarget.removeEventListener('keydown', onArrowKeydown, true)
		keydownTarget = null
	}

	/**
	 * 设置弹层原本按普通设置菜单的窄宽度定位，加到播放列表宽度后会从
	 * 右边溢出视口。这里量出溢出量，用负 margin 把整个弹层拉回来。
	 */
	function alignSubmenu(): void {
		let attempts = 0
		const attempt = () => {
			attempts += 1
			if (!settings || settings.submenu.hidden) {
				if (attempts < 12) window.requestAnimationFrame(attempt)
				return
			}
			const popup = settings.popup
			popup.style.removeProperty('--unfurl-source-shift')
			const rect = popup.getBoundingClientRect()
			const overflow = window.innerWidth - 8 - rect.right
			if (overflow < 0) {
				popup.style.setProperty('--unfurl-source-shift', `${overflow}px`)
			}
		}
		window.requestAnimationFrame(attempt)
	}

	function mountControls(): void {
		const trigger = document.createElement('button')
		trigger.type = 'button'
		trigger.id = CONTROLS_TRIGGER_ID
		trigger.className = 'media-button unfurl-source-trigger'
		trigger.setAttribute('commandfor', CONTROLS_MENU_ID)
		trigger.setAttribute('aria-haspopup', 'menu')
		trigger.setAttribute('aria-label', '切换播放列表')
		trigger.title = '切换播放列表'
		trigger.innerHTML = PLAYLIST_ICON

		const menu = document.createElement('media-menu') as MediaMenuElement
		menu.id = CONTROLS_MENU_ID
		menu.className =
			'media-popup media-popup-surface media-menu-popup media-menu-resizable-popup unfurl-source-menu'
		menu.setAttribute('side', 'top')
		menu.setAttribute('align', 'end')

		const content = document.createElement('media-menu-content')
		content.className = 'media-menu-content unfurl-source-content'
		content.append(body)
		menu.append(content)
		controlsBar.prepend(menu)
		controlsBar.prepend(trigger)

		controls = { trigger, menu }

		trigger.addEventListener('click', () => {
			refreshCurrent()
			void syncSubscriptions()
		})
		menu.addEventListener('open-change', (event) => {
			const { open } = (event as CustomEvent<{ open: boolean }>).detail
			if (open) focusCurrent()
		})
		attachKeydown(menu)
	}

	function mountSettings(): void {
		const settingsButton = root.querySelector<HTMLElement>(
			'.video-controls-settings-button',
		)
		const popupId = settingsButton?.getAttribute('commandfor')
		const popup = popupId
			? root.querySelector<MediaMenuElement>(`#${CSS.escape(popupId)}`)
			: null
		const settingsContent = popup?.querySelector<HTMLElement>(
			':scope > media-menu-content',
		)
		if (!popup || !settingsContent) {
			console.warn('找不到播放器设置菜单，播放列表留在控制条')
			mode = 'controls'
			mountControls()
			return
		}

		const submenu = document.createElement('media-menu-content')
		submenu.id = SETTINGS_SUBMENU_ID
		submenu.className = 'media-menu-content unfurl-source-submenu'

		const back = document.createElement('media-menu-item')
		back.className = 'media-menu-back-item'
		back.innerHTML = `
			<media-icon family="neutral" name="chevron" class="media-menu-back-chevron"></media-icon>
			<span>播放列表</span>
		`

		submenu.append(back, body)
		popup.append(submenu)

		const item = document.createElement('media-menu-item')
		item.id = SETTINGS_ITEM_ID
		item.className = 'media-menu-trigger-item unfurl-source-settings-item'
		item.setAttribute('commandfor', SETTINGS_SUBMENU_ID)

		const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
		icon.setAttribute('viewBox', '0 0 24 24')
		icon.setAttribute('fill', 'none')
		icon.setAttribute('stroke', 'currentColor')
		icon.setAttribute('stroke-width', '1.8')
		icon.setAttribute('stroke-linecap', 'round')
		icon.setAttribute('stroke-linejoin', 'round')
		icon.setAttribute('aria-hidden', 'true')
		icon.classList.add('media-menu-trigger-item-icon')
		icon.innerHTML = '<path d="M4 6h16M4 12h10M4 18h15" />'

		const label = document.createElement('span')
		label.className = 'unfurl-source-settings-label'
		label.textContent = '播放列表'

		const hint = document.createElement('span')
		hint.className = 'media-menu-hint'
		const hintLabel = document.createElement('span')
		hintLabel.className = 'media-menu-hint-label'
		const chevron = document.createElement('media-icon')
		chevron.setAttribute('family', 'neutral')
		chevron.setAttribute('name', 'chevron')
		chevron.className = 'media-menu-forward-chevron'
		hint.append(hintLabel, chevron)

		item.append(icon, label, hint)
		settingsContent.prepend(item)

		// 设置菜单每次打开都刷新 hint：来源名可能在上次挂载后才异步解析完。
		const onOpen = (event: Event) => {
			const { open } = (event as CustomEvent<{ open: boolean }>).detail
			if (open) refreshCurrent()
		}
		popup.addEventListener('open-change', onOpen)
		settings = { popup, item, submenu, hint: hintLabel, onOpen }

		item.addEventListener('click', () => {
			refreshCurrent()
			void syncSubscriptions()
			alignSubmenu()
			focusCurrent()
		})
		attachKeydown(submenu)
	}

	function teardown(): void {
		detachKeydown()
		if (controls) {
			controls.trigger.remove()
			controls.menu.remove()
			controls = null
		}
		if (settings) {
			settings.popup.removeEventListener('open-change', settings.onOpen)
			settings.item.remove()
			settings.submenu.remove()
			settings = null
		}
	}

	function setMode(next: SourceMenuMode): void {
		if (next === mode && (next === 'controls' ? controls : settings)) return
		// 换源成功后模式会切走，先把开着的那层菜单收起来，避免直接拆 DOM。
		if (controls) controls.menu.open = false
		if (settings) settings.popup.open = false
		teardown()
		mode = next
		if (next === 'settings') mountSettings()
		else mountControls()
		refreshCurrent()
	}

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

	mountControls()
	refreshCurrent()

	return { setMode }
}
