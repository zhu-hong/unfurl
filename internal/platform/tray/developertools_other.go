//go:build !darwin || production

package tray

import "github.com/wailsapp/wails/v3/pkg/application"

// addDeveloperToolsItem is a no-op where the WebKit inspector does not exist
// or must not ship (production builds).
func addDeveloperToolsItem(*application.Menu, *application.WebviewWindow) {}

// raiseDeveloperToolsWindow 在没有 inspector 的平台上无事可做。
func raiseDeveloperToolsWindow() {}

// hideDeveloperToolsWindow 在没有 inspector 的平台上无事可做。
func hideDeveloperToolsWindow() {}
