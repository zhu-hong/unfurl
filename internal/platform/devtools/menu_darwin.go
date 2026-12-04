//go:build darwin && (!production || devtools)

package devtools

import "github.com/wailsapp/wails/v3/pkg/application"

// Setup installs the application menu. It keeps wails' default
// menu structure (App/File/Edit/View/Window/Help), rebuilding the View menu
// so its "Toggle Developer Tools" item calls our own helper — wails v3.1.0's
// built-in one is a silent no-op on macOS 26+.
//
// Note: app.Menu.Set() REPLACES the whole menu, so every standard menu must
// be re-added here.
func Setup(app *application.App) {
	// Set up the webview flags as early as possible (before the first page
	// load); the toggle path re-applies them as a fallback.
	enable()

	menu := app.Menu.New()
	menu.AddRole(application.AppMenu)
	menu.AddRole(application.FileMenu)
	menu.AddRole(application.EditMenu)
	viewMenu := menu.AddSubmenu("View")
	viewMenu.AddRole(application.Reload)
	viewMenu.AddRole(application.ForceReload)
	viewMenu.Add("Toggle Developer Tools").
		SetAccelerator("Alt+Command+I").
		OnClick(func(ctx *application.Context) {
			toggle()
		})
	viewMenu.AddSeparator()
	viewMenu.AddRole(application.ResetZoom)
	viewMenu.AddRole(application.ZoomIn)
	viewMenu.AddRole(application.ZoomOut)
	viewMenu.AddSeparator()
	viewMenu.AddRole(application.ToggleFullscreen)
	menu.AddRole(application.WindowMenu)
	menu.AddRole(application.HelpMenu)
	app.Menu.Set(menu)
}
