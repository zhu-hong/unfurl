package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

type capabilitiesDTO struct {
	Trackpad bool `json:"trackpad"`
}

// registerCapabilityRoutes 暴露服务端能力，前端用它过滤平台专属工具。
func registerCapabilityRoutes(engine *gin.Engine, deps Deps) {
	engine.GET("/api/capabilities", func(c *gin.Context) {
		c.JSON(http.StatusOK, capabilitiesDTO{
			Trackpad: deps.Trackpad != nil && deps.Trackpad.Supported(),
		})
	})
}
