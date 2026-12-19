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
	// CORS runs before routing so preflights are answered here, not by the
	// method-mismatch branch below (which would return 405 and fail the browser).
	// Recovery writes the protocol envelope instead of gin's empty 500 body.
	engine.Use(recoveryMiddleware(gin.DefaultErrorWriter), corsMiddleware())
	// Enabled so a wrong method gets 405 instead of 404; NoRoute handles the rest.
	engine.HandleMethodNotAllowed = true
	engine.NoMethod(func(c *gin.Context) {
		abortWithError(c, http.StatusMethodNotAllowed, CodeMethodNotAllowed, "method not allowed")
	})

	registerHealthRoutes(engine)
	registerAdBlockRoutes(engine, deps)
	registerSubscriptionRoutes(engine, deps)
	registerChatRoutes(engine, deps)
	registerChatFileRoutes(engine, deps)
	registerCapabilityRoutes(engine, deps)
	registerTrackpadRoutes(engine, deps)
	registerWebRoutes(engine, web)

	return engine
}
