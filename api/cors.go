package api

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// writeCORSHeaders allows the Wails window to call the local API. The window's
// origin differs from the service origin (wails:// in packaged builds, the Vite
// port during development), so the browser needs an explicit allowance. The
// service is a local tool, not a shared backend, which is why the allowance is
// open.
func writeCORSHeaders(c *gin.Context) {
	c.Header("Access-Control-Allow-Origin", "*")
	c.Header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	c.Header("Access-Control-Allow-Headers", "Content-Type")
}

// corsMiddleware answers preflights for routes Gin has already matched.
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

// isAPIPreflight reports a preflight for a route Gin has no OPTIONS handler for,
// which is every one of them: Gin does not synthesize OPTIONS routes.
func isAPIPreflight(c *gin.Context) bool {
	return c.Request.Method == http.MethodOptions && strings.HasPrefix(c.Request.URL.Path, "/api/")
}
