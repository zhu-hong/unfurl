import episodeMenuStyles from './episode-menu.css?inline'
import type { Episode } from './playlist'
import { injectShadowStyle } from './shadow-style'

export interface EpisodeMenu {
	setCurrent(index: number): void
}

interface MediaMenuElement extends HTMLElement {
	open: boolean
}

interface IndexedEpisode {
	episode: Episode
	index: number
}

interface EpisodeItemSlot {
	element: HTMLElement
	label: HTMLSpanElement
}

interface EpisodeSelection {
	items: IndexedEpisode[]
	total: number
	truncated: boolean
}

const MENU_ID = 'unfurl-episode-menu'
const TRIGGER_ID = 'unfurl-episode-trigger'
/** 一次最多渲染多少条，搜索和空查询都受这个上限约束。 */
const RENDER_LIMIT = 100
/** 空查询时以当前集为中心，前后各留多少集。 */
const WINDOW_RADIUS = 30
/** 总集数超过这个值才显示搜索框。 */
const SEARCH_MIN_EPISODES = 50

/**
 * 只选出一部分集数挂到 DOM。空查询显示当前集附近的一段，避免几百上千集
 * 一次性建满节点；有查询时按名称和序号过滤，最多返回 RENDER_LIMIT 条。
 */
export function selectEpisodes(
	episodes: Episode[],
	currentIndex: number,
	query: string,
): EpisodeSelection {
	const keyword = query.trim()

	if (!keyword) {
		const showAll = episodes.length <= RENDER_LIMIT
		const windowSize = WINDOW_RADIUS * 2 + 1
		const start = showAll
			? 0
			: Math.min(
					Math.max(0, currentIndex - WINDOW_RADIUS),
					Math.max(0, episodes.length - windowSize),
				)
		const end = showAll
			? episodes.length
			: Math.min(episodes.length, start + windowSize)

		return {
			items: episodes
				.slice(start, end)
				.map((episode, offset) => ({ episode, index: start + offset })),
			total: episodes.length,
			truncated: !showAll,
		}
	}

	const lower = keyword.toLowerCase()
	const numeric = /^\d+$/.test(keyword) ? Number(keyword) : 0
	const items: IndexedEpisode[] = []
	let total = 0

	for (const [index, episode] of episodes.entries()) {
		const byNumber = numeric > 0 && index + 1 === numeric
		if (!byNumber && !episode.name.toLowerCase().includes(lower)) continue

		total += 1
		if (items.length < RENDER_LIMIT) items.push({ episode, index })
	}

	return { items, total, truncated: total > RENDER_LIMIT }
}

export function clearEpisodeMenu(root: ShadowRoot): void {
	root.querySelector(`#${TRIGGER_ID}`)?.remove()
	root.querySelector(`#${MENU_ID}`)?.remove()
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
		list.scrollTop = 0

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
		// 等 v10 完成打开和初始高亮后，把当前集滚进可视区。
		// 不主动聚焦搜索框，需要搜索时用户自己点。
		window.requestAnimationFrame(() => {
			window.requestAnimationFrame(() => {
				if (!menu.open) return

				const current = list.querySelector<HTMLElement>('[aria-current="true"]')
				if (current) {
					const listRect = list.getBoundingClientRect()
					const currentRect = current.getBoundingClientRect()
					const offset = currentRect.top - listRect.top + list.scrollTop
					list.scrollTop = Math.max(
						0,
						offset - (list.clientHeight - currentRect.height) / 2,
					)
				}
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
	}

	render()
	setCurrent(initialIndex)
	return { setCurrent }
}
