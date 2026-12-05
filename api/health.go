package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// registerHealthRoutes mounts the liveness endpoint. Clients use it to check
// that the HTTP service is up.
func registerHealthRoutes(r gin.IRouter) {
	r.GET("/healthz", healthz)
}

// healthz answers with 200 and an empty body.
func healthz(c *gin.Context) {
	c.Status(http.StatusOK)
}
