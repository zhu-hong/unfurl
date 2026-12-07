/// <reference types="vite/client" />

declare const hasWails: boolean

interface Window {
	/** 首屏挂载完成的标志，index.html 的开屏脚本读取后开始淡出。 */
	__unfurlReady?: boolean
}
