import { mustQuery } from '../shared/dom'

const notice = mustQuery<HTMLElement>('#notice')
const noticeText = mustQuery<HTMLElement>('#notice .notice-text')
const noticeDetail = mustQuery<HTMLElement>('#notice .notice-detail')
const noticeRetry = mustQuery<HTMLButtonElement>('#notice-retry')

let retryAction: (() => void) | null = null

/** 页面中央的加载/错误提示；只有加载和错误用，成功态不弹。 */
export function showNotice(
	message: string,
	state: 'loading' | 'error' = 'loading',
	detail = '',
	retry?: () => void,
): void {
	noticeText.textContent = message
	noticeDetail.textContent = detail
	noticeDetail.hidden = detail === ''
	retryAction = retry ?? null
	noticeRetry.hidden = !retry
	notice.dataset.state = state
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
	showNotice('正在加载…')
	action()
})
