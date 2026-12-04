package main

import (
	"embed"

	"log"

	"github.com/wailsapp/wails/v3/pkg/application"

	"local/unfurl/internal/platform/devtools"
	"local/unfurl/internal/platform/tray"
)

// Wails uses Go's `embed` package to embed the frontend files into the binary.
// Any files in the frontend/dist folder will be embedded into the binary and
// made available to the frontend.
// See https://pkg.go.dev/embed for more information.

//go:embed all:frontend/dist
var assets embed.FS

// trayIcon is the app icon scaled down to 44px (22pt on a 2x display). Windows
// picks the small icon size from it.
//
//go:embed build/trayicon.png
var trayIcon []byte

// trayTemplateIcon is the fan from the app icon as a monochrome template
// glyph. macOS renders it black or white to match the menu bar; a detailed
// 22pt bitmap of the whole app icon turns to mud at that size.
//
//go:embed build/trayicon-template.png
var trayTemplateIcon []byte

// main function serves as the application's entry point. It initializes the application,
// creates the main window, and runs the application until it exits.
func main() {

	// Create a new Wails application by providing the necessary options.
	// 'Name' and 'Description' are application metadata.
	// 'Assets' configures the asset server with the 'FS' variable pointing to the frontend files.
	// 'Mac' options tailor the application when running on macOS.
	app := application.New(application.Options{
		Name:        "Unfurl",
		Description: "桌面小工具集",
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			// Accessory keeps the app out of the Dock and the app switcher;
			// the tray menu is the only entry point.
			ActivationPolicy: application.ActivationPolicyAccessory,
			// Closing the window hides it instead of ending the process.
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
	})

	// Create the main window.
	mainWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "Unfurl",
		// Window sized to the golden ratio (1000 / 618 ≈ 1.618).
		Width:     1000,
		Height:    618,
		MinWidth:  780,
		MinHeight: 580,
		Mac: application.MacWindow{
			WindowClass: application.MacWindowClassPanel,
			PanelPreferences: application.MacPanelPreferences{
				NonActivating:          true,
				BecomesKeyOnlyIfNeeded: true,
			},
			InvisibleTitleBarHeight: 50,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
		BackgroundColour: application.NewRGB(6, 7, 15),
		URL:              "/",
	})

	// Install the app menu with a working "Toggle Developer Tools" (⌥⌘I).
	// No-op in production builds and on non-macOS platforms.
	devtools.Setup(app)

	// Register the tray icon, its menu, and the hide-on-close hook.
	tray.Setup(app, mainWindow, trayIcon, trayTemplateIcon)

	// Run the application. This blocks until the application has been exited.
	err := app.Run()

	// If an error occurred while running the application, log it and exit.
	if err != nil {
		log.Fatal(err)
	}
}
