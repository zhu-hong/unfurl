const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : ''

// Wails 页面由 index.html 注入 hasWails，浏览器里为 false。
const inWails = typeof hasWails !== 'undefined' && Boolean(hasWails)

export const isMac = userAgent.includes('Mac')
export const isWindows = userAgent.includes('Windows')
export const isWails = inWails

// 平台和运行环境一起判断，省得各处重复写 hasWails && isMac。
export const isWailsMac = inWails && isMac
export const isWailsWindows = inWails && isWindows
