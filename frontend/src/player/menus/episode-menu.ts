import type { Episode } from '../core/playlist'
import { injectShadowStyle } from '../shared/shadow-style'
import episodeMenuStyles from './episode-menu.css?inline'
import { RENDER_LIMIT, selectEpisodes } from './episode-selection'

export interface EpisodeMenu {
	setCurrent(index: number): void
}

interface MediaMenuElement extends HTMLElement {
	open: boolean
}

interface EpisodeItemSlot {
	element: HTMLElement
	label: HTMLSpanElement
}

const MENU_ID = 'unfurl-episode-menu'
const TRIGGER_ID = 'unfurl-episode-trigger'
/** 总集数超过这个值才显示搜索框。 */
const SEARCH_MIN_EPISODES = 50

export function clearEpisodeMenu(root: ShadowRoot): void {
	root.querySelector(`#${TRIGGER_ID}`)?.remove()
	root.querySelector(`#${MENU_ID}`)?.remove()
	for (const button of root.querySelectorAll('.unfurl-episode-nav-button')) {
		button.remove()
	}
}

/** 上/下一集按钮：跳过一条的图标（三角加竖条），和快退/快进的双箭头区分开。 */
function createNavButton(
	kind: 'prev' | 'next',
	label: string,
): HTMLButtonElement {
	const button = document.createElement('button')
	button.type = 'button'
	button.className = `media-button unfurl-episode-nav-button unfurl-episode-${kind}`
	button.setAttribute('aria-label', label)
	button.title = label
	button.innerHTML =
		kind === 'prev'
			? '<svg viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M13.5 4.5 6.5 9l7 4.5V4.5Z" fill="currentColor" stroke="none"/><path d="M4.5 4.5v9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
			: '<svg viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M4.5 4.5 11.5 9l-7 4.5V4.5Z" fill="currentColor" stroke="none"/><path d="M13.5 4.5v9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
	return button
}

/**
 * 在 Neutral 的控制条右侧挂一个带搜索的选集菜单。菜单本体、定位和
 * 外部点击仍交给 v10 的 media-menu；这里只控制渲染哪些条目。
 */
export function mountEpisodeMenu(
	root: ShadowRoot,
	episodes: Episode[],
	initialIndex: number,
	onSelect: (index: number) => void,
): EpisodeMenu | null {
	const controlsEnd = root.querySelector<HTMLElement>('.video-controls-end')
	if (!controlsEnd) {
		console.warn('找不到播放器控制条，选集菜单未挂载')
		return null
	}

	clearEpisodeMenu(root)
	injectShadowStyle(root, 'data-episode-menu', episodeMenuStyles)

	let currentIndex = initialIndex
	let renderTimer: number | null = null
	let composing = false

	const trigger = document.createElement('button')
	trigger.type = 'button'
	trigger.id = TRIGGER_ID
	trigger.className = 'unfurl-episode-trigger'
	trigger.setAttribute('commandfor', MENU_ID)
	trigger.setAttribute('aria-haspopup', 'menu')

	const triggerLabel = document.createElement('span')
	triggerLabel.className = 'unfurl-episode-label'
	trigger.append(triggerLabel)

	const menu = document.createElement('media-menu') as MediaMenuElement
	menu.id = MENU_ID
	menu.className =
		'media-popup media-popup-surface media-menu-popup media-menu-resizable-popup unfurl-episode-menu'
	menu.setAttribute('side', 'top')
	menu.setAttribute('align', 'end')

	const content = document.createElement('media-menu-content')
	content.className = 'media-menu-content'

	const search = document.createElement('input')
	search.type = 'search'
	search.id = 'unfurl-episode-search'
	search.name = 'episode-search'
	search.className = 'unfurl-episode-search'
	search.placeholder = '搜索集名或序号'
	search.setAttribute('aria-label', '搜索选集')
	search.autocomplete = 'off'
	search.spellcheck = false
	// 集数少时菜单本身就能一眼看完，不显示搜索框。
	const searchEnabled = episodes.length > SEARCH_MIN_EPISODES
	search.hidden = !searchEnabled

	const hint = document.createElement('p')
	hint.className = 'unfurl-episode-hint'

	const list = document.createElement('div')
	list.className = 'unfurl-episode-list'

	content.append(search, hint, list)
	menu.append(content)
	// 放到进度条右侧、设置按钮左侧。
	controlsEnd.prepend(menu)
	controlsEnd.prepend(trigger)

	// 上一集放播放键左边，下一集放右边；没有播放键就都放到控制条开头。
	const prevButton = createNavButton('prev', '上一集')
	const nextButton = createNavButton('next', '下一集')

	const controlsStart = root.querySelector<HTMLElement>('.video-controls-start')
	if (!controlsStart) {
		console.warn('找不到播放控制条，上/下一集按钮未挂载')
	} else {
		const playButton = controlsStart.querySelector(
			'.video-controls-play-button',
		)
		if (playButton) {
			playButton.before(prevButton)
			playButton.after(nextButton)
		} else {
			controlsStart.prepend(prevButton, nextButton)
		}
	}

	// 点完导航按钮后把焦点还给播放器：按钮到片头/片尾会隐藏，
	// 焦点留在隐藏按钮上会掉回 body，快捷键就断了。
	const focusStage = () => {
		root.querySelector<HTMLElement>('media-container')?.focus({
			preventScroll: true,
		})
	}
	prevButton.addEventListener('click', () => {
		if (currentIndex > 0) onSelect(currentIndex - 1)
		focusStage()
	})
	nextButton.addEventListener('click', () => {
		if (currentIndex < episodes.length - 1) onSelect(currentIndex + 1)
		focusStage()
	})

	// 固定池子复用节点：过滤时只改文字和 hidden，不增删 item。
	// v10 在 item 重新注册时会重新高亮并抢走输入框焦点，复用节点才稳。
	const pool: EpisodeItemSlot[] = []
	for (
		let index = 0;
		index < Math.min(episodes.length, RENDER_LIMIT);
		index += 1
	) {
		const element = document.createElement('media-menu-item')
		element.className =
			'media-menu-item media-menu-trigger-item unfurl-episode-item'
		element.hidden = true

		const label = document.createElement('span')
		label.className = 'unfurl-episode-name'

		const check = document.createElement('media-icon')
		check.setAttribute('family', 'neutral')
		check.setAttribute('name', 'check')
		check.className = 'media-menu-radio-item-icon unfurl-episode-check'

		element.append(label, check)
		list.append(element)
		pool.push({ element, label })
	}

	list.addEventListener('click', (event) => {
		const target = event.target as Element | null
		const element = target?.closest<HTMLElement>(
			'media-menu-item[data-episode-index]',
		)
		if (!element || element.hidden) return

		const index = Number(element.dataset.episodeIndex)
		if (Number.isInteger(index) && index >= 0) onSelect(index)
	})

	const render = () => {
		const { items, total, truncated } = selectEpisodes(
			episodes,
			currentIndex,
			search.value,
		)

		for (const [slotIndex, slot] of pool.entries()) {
			const entry = items[slotIndex]
			if (!entry) {
				slot.element.hidden = true
				slot.element.removeAttribute('data-episode-index')
				slot.element.removeAttribute('aria-current')
				continue
			}

			slot.element.hidden = false
			slot.element.dataset.episodeIndex = String(entry.index)
			slot.element.title = entry.episode.name
			slot.label.textContent = entry.episode.name
			if (entry.index === currentIndex) {
				slot.element.setAttribute('aria-current', 'true')
			} else {
				slot.element.removeAttribute('aria-current')
			}
		}

		if (!searchEnabled) {
			hint.textContent = ''
		} else if (items.length === 0) {
			hint.textContent = '没有匹配的选集'
		} else if (search.value.trim()) {
			// 不显示匹配数量，只在结果被截断时提示继续输入。
			hint.textContent = truncated ? '结果较多，继续输入缩小范围' : ''
		} else if (truncated) {
			hint.textContent = `共 ${total} 集`
		} else {
			hint.textContent = ''
		}
		hint.hidden = hint.textContent === ''
	}

	const queueRender = () => {
		if (renderTimer !== null) window.clearTimeout(renderTimer)
		renderTimer = window.setTimeout(() => {
			renderTimer = null
			// 过滤结果从顶部看起；滚动容器是 v10 的菜单内容。
			content.scrollTop = 0
			render()
		}, 80)
	}

	search.addEventListener('compositionstart', () => {
		composing = true
	})
	search.addEventListener('compositionend', () => {
		composing = false
		queueRender()
	})
	search.addEventListener('input', () => {
		if (!composing) queueRender()
	})

	// v10 的菜单会把字母键当 typeahead、把方向键当菜单导航并 preventDefault，
	// 不拦住就没法在输入框里输入。上下键自己处理，直接把焦点送进可见列表。
	search.addEventListener('keydown', (event) => {
		if (event.isComposing) {
			event.stopPropagation()
			return
		}
		if (event.key === 'Escape') {
			event.preventDefault()
			menu.open = false
			trigger.focus()
			return
		}
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault()
			event.stopPropagation()
			const visible = list.querySelectorAll<HTMLElement>(
				'media-menu-item:not([hidden])',
			)
			const target = visible[event.key === 'ArrowDown' ? 0 : visible.length - 1]
			target?.focus()
			return
		}
		if (event.key === 'Enter') {
			event.preventDefault()
			event.stopPropagation()
			if (!search.value.trim()) return
			list.querySelector<HTMLElement>('media-menu-item:not([hidden])')?.click()
			return
		}
		event.stopPropagation()
	})

	menu.addEventListener('open-change', (event) => {
		const { open } = (event as CustomEvent<{ open: boolean }>).detail
		composing = false
		if (!open) {
			if (renderTimer !== null) {
				window.clearTimeout(renderTimer)
				renderTimer = null
			}
			return
		}

		search.value = ''
		render()
		// 等 v10 完成打开和初始高亮后，把当前集滚进可视区。滚动容器是
		// v10 的菜单内容（列表本身 overflow: visible），不是 list。
		// 不主动聚焦搜索框，需要搜索时用户自己点。
		window.requestAnimationFrame(() => {
			window.requestAnimationFrame(() => {
				if (!menu.open) return

				const current = list.querySelector<HTMLElement>('[aria-current="true"]')
				if (!current) return

				const contentRect = content.getBoundingClientRect()
				const currentRect = current.getBoundingClientRect()
				const offset = currentRect.top - contentRect.top + content.scrollTop
				content.scrollTop = Math.max(
					0,
					offset - (content.clientHeight - currentRect.height) / 2,
				)
			})
		})
	})

	const setCurrent = (index: number) => {
		const episode = episodes[index]
		if (!episode) return
		currentIndex = index
		triggerLabel.textContent = episode.name
		trigger.title = episode.name

		for (const { element } of pool) {
			if (element.hidden) continue
			if (Number(element.dataset.episodeIndex) === index) {
				element.setAttribute('aria-current', 'true')
			} else {
				element.removeAttribute('aria-current')
			}
		}

		prevButton.hidden = index <= 0
		nextButton.hidden = index >= episodes.length - 1
	}

	render()
	setCurrent(initialIndex)
	return { setCurrent }
}
