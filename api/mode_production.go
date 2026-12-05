//go:build production

package api

import "github.com/gin-gonic/gin"

// ginMode is ReleaseMode for packaged builds, which compile with the
// production tag. The debug route dump is noise there.
const ginMode = gin.ReleaseMode
