export const APP_NAME = 'Unfurl'
export const APP_VERSION = '0.1.0'

// Wails 窗口永远跑在本机，固定走回环，不受 IP 变动和多网卡影响。
export const LOOPBACK_BASE = 'http://127.0.0.1:12138'

// 不在 Wails 里就说明页面是本机 HTTP 服务（gin 静态资源）提供的，用它自己的 origin：
// 从局域网另一台机器打开时，请求才会打到 Unfurl 所在的机器，而不是访问者的回环。
export const API_BASE = hasWails ? LOOPBACK_BASE : window.location.origin
