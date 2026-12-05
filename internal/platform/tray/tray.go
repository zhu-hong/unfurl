// Package tray owns the status bar item and the window lifecycle that makes
// Unfurl a menu bar app: closing the window hides it, the process keeps
// running, and quitting goes through the tray menu.
package tray

import (
	"runtime"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// Setup registers the tray icon and menu, and turns the window close button
// into a hide. Both icons must be square PNGs; macOS scales them to the status
// bar thickness, Windows to the small icon size.
//
// macOS gets the monochrome template glyph: template images are tinted by the
// system for light and dark menu bars, and their edges stay crisp at 22pt.
// Windows has no template support, so it keeps the colour app icon.
func Setup(app *application.App, window *application.WebviewWindow, icon, templateIcon []byte) {
	statusItem := app.SystemTray.New()
	statusItem.SetTooltip("Unfurl")
	if runtime.GOOS == "darwin" {
		statusItem.SetTemplateIcon(templateIcon)
	} else {
		statusItem.SetIcon(icon)
	}

	// Left click brings the window forward; the menu is right-click only.
	// The panel is non-activating, so Focus orders it front and makes it key
	// without activating the app or changing the window level.
	statusItem.OnClick(func() {
		show(window)
	})
	statusItem.OnRightClick(func() {
		statusItem.OpenMenu()
	})

	menu := app.NewMenu()
	menu.Add("显示 Unfurl").OnClick(func(*application.Context) {
		show(window)
	})
	addDeveloperToolsItem(menu, window)
	menu.AddSeparator()
	menu.Add("版本 " + appVersion()).SetEnabled(false)
	menu.Add("退出 Unfurl").OnClick(func(*application.Context) {
		app.Quit()
	})
	statusItem.SetMenu(menu)

	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		hideWindow(window)
		e.Cancel()
	})

	// Accessory apps are not activated by LaunchServices, so the window
	// created at startup lands behind the active app. Focus it once when it
	// first becomes visible; later shows are handled by show().
	var startupFocus sync.Once
	window.OnWindowEvent(events.Common.WindowShow, func(*application.WindowEvent) {
		startupFocus.Do(func() {
			window.Focus()
		})
	})

	registerShortcuts(window)
}

// hideWindow 隐藏应用窗口，并关闭可能开着的独立 inspector 窗口。
func hideWindow(window *application.WebviewWindow) {
	hideDeveloperToolsWindow()
	window.Hide()
}

// show restores the window from hidden or minimised state. Without a Dock
// icon the tray menu is the only way back, so a minimised window must be
// unminimised before it can be focused.
func show(window *application.WebviewWindow) {
	if window.IsMinimised() {
		window.UnMinimise()
	}
	if !windowIsVisible(window) {
		// Hide the native window until the webview has presented a frame.
		// orderOut tears down the on-screen surface, so showing it directly
		// would flash an empty window for a frame or two.
		startReveal(window)
		window.Show()
		finishReveal(window)
	}
	window.Focus()
	raiseDeveloperToolsWindow()
}
