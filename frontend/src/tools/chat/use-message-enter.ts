import { useEffect, useState } from 'react'

// Activity 隐藏再显示会让仍在元素上的 CSS 动画重播；入场只留一次，播完就去掉动画类。
const MESSAGE_ENTER_MS = 460

export function useMessageEnterClass(): string | undefined {
	const [entering, setEntering] = useState(true)

	useEffect(() => {
		const timer = window.setTimeout(
			() => setEntering(false),
			MESSAGE_ENTER_MS + 20,
		)
		return () => window.clearTimeout(timer)
	}, [])

	return entering
		? 'motion-safe:animate-[chat-message-in_460ms_cubic-bezier(0.22,0.82,0.26,1)_both]'
		: undefined
}
