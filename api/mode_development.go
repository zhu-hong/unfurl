//go:build !production

package api

import "github.com/gin-gonic/gin"

// ginMode keeps Gin's debug output, including the route dump, during wails3
// dev and local builds.
const ginMode = gin.DebugMode
