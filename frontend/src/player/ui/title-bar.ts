import './title-bar.css'

type WailsRuntime = typeof import('@wailsio/runtime')
type RuntimeWindow = WailsRuntime['Window']

interface PlayerStoreState {
	started: boolean
	controlsVisible: boolean
}

interface PlayerStore {
	state: PlayerStoreState
	subscribe(callback: () => void): () => void
}

interface VideoPlayerElement extends HTMLElement {
	store: PlayerStore | null
}

function icon(paths: string, className = ''): string {
	return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
}

/**
 * 播放器窗口的自建标题栏。只在 Wails 里启用：
 * - 整条 bar 交给 Wails 拖动，按钮 no-drag；
 * - 拖动区由 Wails 处理窗口移动和双击缩放；
 * - 显隐跟随 v10 player store 的 started / controlsVisible：
 *   加载阶段和播放器控件可见时显示，用户闲置、控件隐藏时一起隐藏；
 *   鼠标停在标题栏上或按钮获得焦点时保持显示；
 * - 右上角：置顶、最小化、最大化/还原、关闭。
 *
 * 必须是 light DOM：Wails 的 drag.js 用 event.target 查 --wails-draggable，
 * 事件从 shadow root 冒泡出来时 target 会被重定向到宿主，导致拖动失效。
 */
class PlayerTitleBarElement extends HTMLElement {
	#bar!: HTMLElement
	#maxButton!: HTMLButtonElement
	#pinButton!: HTMLButtonElement
	#window: RuntimeWindow | null = null
	#unsubscribe: Array<() => void> = []
	#resizeTimer: number | null = null
	#started = false
	#controlsVisible = false
	#hovered = false
	#focused = false

	connectedCallback() {
		if (!this.firstElementChild) this.#render()
		if (!hasWails) {
			this.hidden = true
			return
		}

		this.hidden = false
		this.#bind()
		this.#applyVisibility()
		window.addEventListener('resize', this.#onResize)
		void this.#initRuntime()
		void this.#initV10Sync()
	}

	disconnectedCallback() {
		window.removeEventListener('resize', this.#onResize)
		if (this.#resizeTimer !== null) {
			window.clearTimeout(this.#resizeTimer)
			this.#resizeTimer = null
		}
		this.#unbind()
		for (const off of this.#unsubscribe) off()
		this.#unsubscribe = []
	}

	#render() {
		this.innerHTML = `
			<div class="unfurl-titlebar">
				<div class="unfurl-titlebar-buttons">
					<button type="button" class="unfurl-titlebar-button unfurl-titlebar-pin" data-action="pin" aria-label="置顶" aria-pressed="false" disabled>
						${icon('<path d="M9 3h6l-.8 6.2 3.3 3.3V15H6.5v-2.5l3.3-3.3L9 3Z"/><path d="M12 15v6"/>')}
					</button>
					<button type="button" class="unfurl-titlebar-button" data-action="minimise" aria-label="最小化" disabled>
						${icon('<path d="M5 12h14"/>')}
					</button>
					<button type="button" class="unfurl-titlebar-button unfurl-titlebar-max" data-action="maximise" aria-label="最大化" data-maximised="false" disabled>
						${icon('<rect x="5" y="5" width="14" height="14" rx="1.5"/>', 'unfurl-titlebar-max-icon')}
						${icon('<rect x="8" y="8" width="11" height="11" rx="1.5"/><path d="M5 15V6.5A1.5 1.5 0 0 1 6.5 5H15"/>', 'unfurl-titlebar-restore-icon')}
					</button>
					<button type="button" class="unfurl-titlebar-button unfurl-titlebar-close" data-action="close" aria-label="关闭" disabled>
						${icon('<path d="M6 6l12 12M18 6L6 18"/>')}
					</button>
				</div>
			</div>
		`

		this.#bar = this.querySelector<HTMLElement>('.unfurl-titlebar')!
		this.#maxButton = this.querySelector<HTMLButtonElement>(
			'.unfurl-titlebar-max',
		)!
		this.#pinButton = this.querySelector<HTMLButtonElement>(
			'.unfurl-titlebar-pin',
		)!
	}

	#bind() {
		this.#bar.addEventListener('pointerenter', this.#onBarEnter)
		this.#bar.addEventListener('pointerleave', this.#onBarLeave)
		this.#bar.addEventListener('focusin', this.#onFocusIn)
		this.#bar.addEventListener('focusout', this.#onFocusOut)
		this.#bar.addEventListener('click', this.#onClick)
	}

	#unbind() {
		this.#bar.removeEventListener('pointerenter', this.#onBarEnter)
		this.#bar.removeEventListener('pointerleave', this.#onBarLeave)
		this.#bar.removeEventListener('focusin', this.#onFocusIn)
		this.#bar.removeEventListener('focusout', this.#onFocusOut)
		this.#bar.removeEventListener('click', this.#onClick)
	}

	#onBarEnter = () => {
		this.#hovered = true
		this.#applyVisibility()
	}

	#onBarLeave = () => {
		this.#hovered = false
		this.#applyVisibility()
	}

	#onFocusIn = (event: FocusEvent) => {
		const target = event.target as HTMLElement | null
		// 只认键盘焦点。Windows 上鼠标点按钮也会聚焦，不能让标题栏一直显示。
		if (!target?.matches(':focus-visible')) return
		this.#focused = true
		this.#applyVisibility()
	}

	#onFocusOut = () => {
		this.#focused = false
		this.#applyVisibility()
	}

	#onResize = () => {
		if (this.#resizeTimer !== null) window.clearTimeout(this.#resizeTimer)
		this.#resizeTimer = window.setTimeout(() => {
			this.#resizeTimer = null
			void this.#syncMaximised()
		}, 150)
	}

	#applyVisibility() {
		const visible =
			!this.#started || this.#controlsVisible || this.#hovered || this.#focused
		this.#bar.toggleAttribute('data-hidden', !visible)
	}

	async #initV10Sync() {
		await customElements.whenDefined('video-player')
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
		if (!this.isConnected) return

		const player = document.querySelector<VideoPlayerElement>('video-player')
		const store = player?.store
		if (!store) {
			console.warn('找不到 v10 播放器 store，标题栏不跟随控件显隐')
			return
		}

		const sync = () => {
			const state = store.state
			const started = Boolean(state.started)
			const controlsVisible = Boolean(state.controlsVisible)
			if (
				started === this.#started &&
				controlsVisible === this.#controlsVisible
			)
				return
			this.#started = started
			this.#controlsVisible = controlsVisible
			this.#applyVisibility()
		}

		this.#unsubscribe.push(store.subscribe(sync))
		sync()
	}

	async #initRuntime() {
		try {
			const { Events, Window } = await import('@wailsio/runtime')
			if (!this.isConnected) return
			this.#window = Window
			for (const button of this.querySelectorAll<HTMLButtonElement>(
				'button[data-action]',
			)) {
				button.disabled = false
			}
			await this.#syncMaximised()
			for (const eventName of [
				'common:WindowMaximise',
				'common:WindowUnMaximise',
				'common:WindowRestore',
			]) {
				this.#unsubscribe.push(
					Events.On(eventName, () => {
						void this.#syncMaximised()
					}),
				)
			}
		} catch (error) {
			console.error('初始化播放器标题栏失败', error)
		}
	}

	async #syncMaximised() {
		if (!this.#window) return
		try {
			const maximised = await this.#window.IsMaximised()
			this.#maxButton.dataset.maximised = String(maximised)
			this.#maxButton.setAttribute('aria-label', maximised ? '还原' : '最大化')
		} catch (error) {
			console.error('读取窗口最大化状态失败', error)
		}
	}

	#run(promise: Promise<unknown>, message: string) {
		void promise.catch((error: unknown) => console.error(message, error))
	}

	#onClick = (event: MouseEvent) => {
		const target = event.target as Element | null
		const button = target?.closest<HTMLButtonElement>('button[data-action]')
		if (!button) return

		event.stopPropagation()
		// 鼠标点击后主动失焦；键盘操作保留焦点。
		if (!button.matches(':focus-visible')) button.blur()
		const windowApi = this.#window!

		switch (button.dataset.action) {
			case 'pin': {
				const pinned = this.#pinButton.getAttribute('aria-pressed') !== 'true'
				this.#pinButton.setAttribute('aria-pressed', String(pinned))
				this.#pinButton.setAttribute('aria-label', pinned ? '取消置顶' : '置顶')
				this.#run(windowApi.SetAlwaysOnTop(pinned), '切换窗口置顶失败')
				break
			}
			case 'minimise':
				this.#run(windowApi.Minimise(), '最小化播放器窗口失败')
				break
			case 'maximise':
				this.#run(
					windowApi.ToggleMaximise().then(() => this.#syncMaximised()),
					'切换播放器窗口最大化失败',
				)
				break
			case 'close':
				this.#run(windowApi.Close(), '关闭播放器窗口失败')
				break
		}
	}
}

if (!customElements.get('unfurl-player-titlebar')) {
	customElements.define('unfurl-player-titlebar', PlayerTitleBarElement)
}
