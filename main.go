package main

import (
	"context"
	"embed"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"local/unfurl/api"
	"local/unfurl/internal/platform/devtools"
	"local/unfurl/internal/platform/filesaver"
	"local/unfurl/internal/platform/player"
	"local/unfurl/internal/platform/tray"
	"local/unfurl/internal/repo/remotehttp"
	"local/unfurl/internal/repo/subscriptions"
	"local/unfurl/internal/server"
	"local/unfurl/internal/usecase/adblock"
	"local/unfurl/internal/usecase/subscription"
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

// httpAddr is the fixed address of the HTTP service. It listens for as long as
// the app runs and is released on quit.
const httpAddr = ":12138"

// httpBaseURL is how the app addresses its own service. Players are handed this
// form, so it stays loopback even though the listener accepts LAN traffic.
const httpBaseURL = "http://127.0.0.1:12138"

// playlistTimeout bounds a playlist fetch. Playlists are small; anything slower
// is a dead source, not a slow one.
const playlistTimeout = 15 * time.Second

// main function serves as the application's entry point. It initializes the application,
// creates the main window, and runs the application until it exits.
func main() {

	// Create a new Wails application by providing the necessary options.
	// 'Name' and 'Description' are application metadata.
	// 'Assets' configures the asset server with the 'FS' variable pointing to the frontend files.
	// 'Mac' options tailor the application when running on macOS.
	// One asset handler serves both the Wails window and the HTTP service. It
	// already knows how to find the frontend directory inside the embed and how
	// to reach the Vite dev server during wails3 dev, so sharing it keeps the
	// browser and the window on the same files.
	assetHandler := application.AssetFileServerFS(assets)

	app := application.New(application.Options{
		Name:        "Unfurl",
		Description: "桌面小工具集",
		Assets: application.AssetOptions{
			Handler: assetHandler,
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

	// The ad filter and the subscription tool share one HTTP client: both only
	// read remote text.
	remoteHTTP := remotehttp.New(remotehttp.NewClient(playlistTimeout))

	// The ad filter: fetch a playlist, drop its ad segments, serve the result
	// from memory on every request. Nothing is stored between requests.
	adblockService := adblock.New(remoteHTTP, player.New(func() {
		// IINA 的窗口全部消失后，把 Unfurl 提回原来的层级。
		mainWindow.Show()
		mainWindow.Focus()
	}), httpBaseURL)

	// 订阅把详情页解析结果存在本机 JSON 文件里；下载由 HTTP 端点直接吐文件。
	subscriptionService := subscription.New(
		remoteHTTP,
		subscriptions.NewStore(subscriptionStorePath()),
		filesaver.New(),
		httpBaseURL,
	)

	// Start the HTTP service before the UI runs. Binding happens here rather
	// than in a goroutine so a port conflict fails fast.
	httpServer := server.New(httpAddr, api.NewRouter(assetHandler, api.Deps{
		AdBlock:       adblockService,
		Subscriptions: subscriptionService,
	}))
	if err := httpServer.Start(); err != nil {
		log.Fatalf("failed to start http server: %v", err)
	}

	// Stop the HTTP service when the app quits. Wails runs shutdown hooks
	// synchronously on the main thread, so the port is free before the process
	// exits.
	shutdownHTTP := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(ctx); err != nil {
			log.Printf("failed to shut down http server: %v", err)
		}
	}
	app.OnShutdown(shutdownHTTP)
	// Also covers app.Run returning an error, where the hook may not fire.
	defer shutdownHTTP()

	// Run the application. This blocks until the application has been exited.
	err := app.Run()

	// If an error occurred while running the application, log it and exit.
	if err != nil {
		log.Fatal(err)
	}
}

// subscriptionStorePath 返回订阅 JSON 的固定位置。配置目录取不到时退回临时
// 目录并打日志，工具仍可用，只是重启后订阅可能丢失。
func subscriptionStorePath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		log.Printf("cannot locate config dir, subscriptions fall back to temp: %v", err)
		dir = os.TempDir()
	}
	return filepath.Join(dir, "Unfurl", "subscriptions.json")
}
