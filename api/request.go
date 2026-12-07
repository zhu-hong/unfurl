package api

import "github.com/gin-gonic/gin"

// requestBaseURL 返回调用方实际访问本服务的地址。Wails 窗口请求的是
// 127.0.0.1，生成的回环地址在窗口里可用；局域网设备请求的是本机的局域网
// 地址，生成出来的播放地址在它那边也能直接用。
func requestBaseURL(c *gin.Context) string {
	scheme := "http"
	if c.Request.TLS != nil {
		scheme = "https"
	}
	return scheme + "://" + c.Request.Host
}
