package api

import (
	_ "embed"
	"net/http"

	"github.com/gin-gonic/gin"
)

// faviconICO is the browser tab icon, generated from
// frontend/public/favicon.svg at 16, 24, 32, 48 and 64 px. Embedding keeps
// packaged builds free of external files.
//
//go:embed assets/favicon.ico
var faviconICO []byte

// registerStaticRoutes mounts the files a browser requests on its own, outside
// any API call.
func registerStaticRoutes(r gin.IRouter) {
	r.GET("/favicon.ico", func(c *gin.Context) {
		c.Data(http.StatusOK, "image/x-icon", faviconICO)
	})
}

// registerWebRoutes hands every path without an API route to the frontend
// handler. Registered routes win, so API endpoints never reach it. The frontend
// router runs in hash mode, which is why the app needs no catch-all rewrite and
// an unknown path still returns 404 instead of the app shell.
func registerWebRoutes(r *gin.Engine, web http.Handler) {
	r.NoRoute(func(c *gin.Context) {
		// Preflights reach NoRoute because Gin only matches OPTIONS against
		// routes that declared it. Answer them here for the API paths.
		if isAPIPreflight(c) {
			writeCORSHeaders(c)
			c.AbortWithStatus(http.StatusNoContent)
			return
		}

		// Gin marks unmatched requests as 404 before running this handler.
		// Reset the status so the frontend handler decides: 200 for a file it
		// has, 404 for one it does not.
		c.Status(http.StatusOK)
		web.ServeHTTP(c.Writer, c.Request)
	})
}
