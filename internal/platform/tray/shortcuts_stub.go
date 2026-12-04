//go:build !darwin || !cgo

package tray

import "github.com/wailsapp/wails/v3/pkg/application"

// registerShortcuts is a no-op here: Windows lets the WebView handle the
// standard editing shortcuts, and the macOS implementation needs cgo to reach
// the responder chain.
func registerShortcuts(*application.WebviewWindow) {}
