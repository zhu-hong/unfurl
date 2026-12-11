import { mustQuery } from '../shared/dom'

const notice = mustQuery<HTMLElement>('#notice')
const noticeText = mustQuery<HTMLElement>('#notice .notice-text')
const noticeDetail = mustQuery<HTMLElement>('#notice .notice-detail')
const noticeRetry = mustQuery<HTMLButtonElement>('#notice-retry')

let retryAction: (() => void) | null = null

/** 加载态只有转圈提示，不写文字；加载完成的反馈由播放器自己给。 */
export function showLoading(): void {
	noticeText.textContent = ''
	noticeText.hidden = true
	noticeDetail.textContent = ''
	noticeDetail.hidden = true
	retryAction = null
	noticeRetry.hidden = true
	notice.dataset.state = 'loading'
	// 屏幕阅读器还能读到状态，界面上不显示文字。
	notice.setAttribute('aria-label', '正在加载')
	notice.hidden = false
}

/** 错误态：说明文字、详情和可选的重试按钮。 */
export function showError(
	message: string,
	detail = '',
	retry?: () => void,
): void {
	noticeText.textContent = message
	noticeText.hidden = message === ''
	noticeDetail.textContent = detail
	noticeDetail.hidden = detail === ''
	notice.dataset.state = 'error'
	notice.removeAttribute('aria-label')
	retryAction = retry ?? null
	noticeRetry.hidden = !retry
	notice.hidden = false
}

export function hideNotice(): void {
	notice.hidden = true
	noticeRetry.hidden = true
}

/** 提示当前是不是错误态：播放器清错误时不能误关播放列表错误。 */
export function isNoticeError(): boolean {
	return notice.dataset.state === 'error'
}

noticeRetry.addEventListener('click', () => {
	const action = retryAction
	if (!action) return
	retryAction = null
	showLoading()
	action()
})
