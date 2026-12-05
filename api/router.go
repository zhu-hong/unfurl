package api

import (
	"github.com/gin-gonic/gin"
)

// NewRouter builds the HTTP handler and mounts every route category. It does
// no protocol work itself: each category registers its routes in its own file
// next to this one, so the router stays a table of contents as routes grow.
func NewRouter() *gin.Engine {
	// Packaged builds run in release mode, wails3 dev keeps debug mode.
	gin.SetMode(ginMode)

	engine := gin.New()
	// Recovery keeps a panicking handler from taking the desktop app down.
	engine.Use(gin.Recovery())

	registerHealthRoutes(engine)
	registerStaticRoutes(engine)

	return engine
}
