// Package tray owns the status bar item and the window lifecycle that keeps
// Unfurl running after its window closes: the close button hides the window,
// the process stays alive, and the Dock icon or a left click on the tray icon
// brings it back. Quitting goes through the tray menu or the application menu.
package tray

import (
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"local/unfurl/internal/platform/devtools"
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
	statusItem.OnClick(func() {
		show(window)
	})
	statusItem.OnRightClick(func() {
		statusItem.OpenMenu()
	})

	menu := app.NewMenu()
	menu.Add("版本 " + appVersion()).SetEnabled(false)
	menu.Add("退出 Unfurl").OnClick(func(*application.Context) {
		app.Quit()
	})
	statusItem.SetMenu(menu)

	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		hideWindow(window)
		e.Cancel()
	})
}

// hideWindow 隐藏应用窗口，并关闭可能开着的独立 inspector 窗口。
func hideWindow(window *application.WebviewWindow) {
	devtools.HideInspectorWindow()
	window.Hide()
}

// show restores the window from hidden or minimised state. The Dock icon and
// the tray icon both route here.
func show(window *application.WebviewWindow) {
	// Cmd+H hides the whole application. Unhide it on the main thread first
	// or the window stays invisible no matter how it is ordered in.
	application.InvokeSync(func() {
		application.Get().Show()
	})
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
}
