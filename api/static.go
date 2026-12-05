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
