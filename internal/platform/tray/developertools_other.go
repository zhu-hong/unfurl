//go:build !darwin || production

package tray

import "github.com/wailsapp/wails/v3/pkg/application"

// addDeveloperToolsItem is a no-op where the WebKit inspector does not exist
// or must not ship (production builds).
func addDeveloperToolsItem(*application.Menu) {}
