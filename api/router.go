package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// NewRouter builds the HTTP handler and mounts every route category. It does
// no protocol work itself: each category registers its routes in its own file
// next to this one, so the router stays a table of contents as routes grow.
//
// web serves everything the API routes do not claim. The application passes
// the same asset handler it gives Wails, so the browser and the native window
// read one copy of the frontend. deps carries the usecases the routes call.
func NewRouter(web http.Handler, deps Deps) *gin.Engine {
	// Packaged builds run in release mode, wails3 dev keeps debug mode.
	gin.SetMode(ginMode)

	engine := gin.New()
	// Recovery keeps a panicking handler from taking the desktop app down.
	engine.Use(gin.Recovery())

	registerHealthRoutes(engine)
	registerFengbaoRoutes(engine, deps)
	registerStaticRoutes(engine)
	registerWebRoutes(engine, web)

	return engine
}
