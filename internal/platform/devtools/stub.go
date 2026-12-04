//go:build !darwin || (production && !devtools)

package devtools

import "github.com/wailsapp/wails/v3/pkg/application"

// Setup is a no-op in production builds (private macOS selectors
// must not ship in release binaries) and on non-macOS platforms.
func Setup(app *application.App) {}

// Toggle is a no-op where the WebKit inspector is unavailable.
func Toggle() {}
