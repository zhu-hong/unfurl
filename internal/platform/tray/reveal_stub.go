//go:build !darwin || !cgo

package tray

import "github.com/wailsapp/wails/v3/pkg/application"

// windowIsVisible falls back to the Wails check where there is no native
// window handle.
func windowIsVisible(window *application.WebviewWindow) bool {
	return window.IsVisible()
}

// startReveal and finishReveal only mask a macOS repaint gap; other platforms
// show the window directly.
func startReveal(*application.WebviewWindow) {}

func finishReveal(*application.WebviewWindow) {}
