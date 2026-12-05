package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// writeCORSHeaders allows the Wails window to call the local API. The window's
// origin differs from the service origin (wails:// in packaged builds, the Vite
// port during development), so the browser needs an explicit allowance. The
// service is a local tool, not a shared backend, which is why the allowance is
// open.
func writeCORSHeaders(c *gin.Context) {
	c.Header("Access-Control-Allow-Origin", "*")
	c.Header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
	c.Header("Access-Control-Allow-Headers", "Content-Type")
}

// corsMiddleware answers preflights and adds the CORS headers. It is mounted on
// the engine, not the /api group, so preflights are answered before gin's
// method routing can turn an OPTIONS request into a 405.
func corsMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		writeCORSHeaders(c)
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}
