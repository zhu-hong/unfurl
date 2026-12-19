package main

import (
	"context"
	"embed"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"local/unfurl/api"
	"local/unfurl/internal/platform/appmenu"
	"local/unfurl/internal/platform/devtools"
	"local/unfurl/internal/platform/filesaver"
	"local/unfurl/internal/platform/input"
	"local/unfurl/internal/platform/localnet"
	"local/unfurl/internal/platform/player"
	"local/unfurl/internal/platform/tray"
	"local/unfurl/internal/repo/filedownload"
	"local/unfurl/internal/repo/filestore"
	"local/unfurl/internal/repo/remotehttp"
	"local/unfurl/internal/repo/subscriptions"
	"local/unfurl/internal/server"
	"local/unfurl/internal/service"
	"local/unfurl/internal/usecase/adblock"
	"local/unfurl/internal/usecase/chat"
	"local/unfurl/internal/usecase/chatfile"
	"local/unfurl/internal/usecase/subscription"
	"local/unfurl/internal/usecase/trackpad"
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
			// 普通应用：出现在 Dock、Cmd+Tab 和系统菜单栏里，托盘是第二个入口。
			ActivationPolicy: application.ActivationPolicyRegular,
			// 关闭窗口只隐藏，进程继续驻留托盘。
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
	})

	// Create the main window.
	mainWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "Unfurl",
		// Window sized to the golden ratio (1000 / 618 ≈ 1.618).
		Width:     1000,
		Height:    618,
		MinWidth:  375,
		MinHeight: 667,
		// Windows 去掉系统标题栏，拖拽区和最小化/最大化/关闭按钮由前端标题栏
		// 提供；macOS 继续用 HiddenInset 的交通灯，不需要整窗无边框。
		Frameless: runtime.GOOS == "windows",
		Mac: application.MacWindow{
			// 标准 NSWindow：点击窗口会激活应用，交通灯和菜单栏都按普通应用走。
			InvisibleTitleBarHeight: 50,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
		BackgroundColour: application.NewRGB(6, 7, 15),
		URL:              "/",
	})

	// 尽早打开 WebKit 的 inspector 开关。生产构建和非 macOS 平台是空实现。
	devtools.Enable()

	// 注册 macOS 系统菜单栏。Windows 没有全局菜单，这里是空实现。
	appmenu.Setup(app)

	// Register the tray icon, its menu, and the hide-on-close hook.
	tray.Setup(app, mainWindow, trayIcon, trayTemplateIcon)

	// The ad filter and the subscription tool share one HTTP client: both only
	// read remote text.
	remoteHTTP := remotehttp.New(remotehttp.NewClient(playlistTimeout))

	// The ad filter: fetch a playlist, drop its ad segments, serve the result
	// from memory on every request. Nothing is stored between requests.
	adblockService := adblock.New(remoteHTTP, player.New())
	app.RegisterService(application.NewService(service.NewPlayer(adblockService, app)))

	// 订阅把详情页解析结果存在本机 JSON 文件里；下载由 HTTP 端点直接吐文件。
	subscriptionService := subscription.New(
		remoteHTTP,
		subscriptions.NewStore(subscriptionStorePath()),
		filesaver.New(),
	)

	// 聊天室是单进程内存房间：连接、成员和消息都不落盘，重启即空。
	chatHub := chat.NewHub(20)

	// 共享文件：元数据在内存；已完成内容持久缓存，上传中的暂存放在本进程目录。
	fileStoreRootPath := fileStoreRoot()
	fileStore, fileErr := filestore.NewInstance(fileStoreRootPath)
	if fileErr != nil {
		log.Fatalf("failed to prepare file store: %v", fileErr)
	}
	chatFiles, chatFilesErr := chatfile.New(fileStore)
	if chatFilesErr != nil {
		log.Fatalf("failed to prepare chat files: %v", chatFilesErr)
	}
	downloader := chatfile.NewDownloader(filedownload.NewSource(), filedownload.NewSink())
	downloader.SetListener(func(download chatfile.Download) {
		app.Event.Emit("chat:download", service.NewDownloadEvent(download))
	})
	app.RegisterService(application.NewService(service.NewFile(chatFiles, downloader, app, fileStoreRootPath)))

	// 触摸板只在辅助功能权限检查通过后才运行；启动时不主动弹系统授权框。
	trackpadInput := input.New()
	trackpadService := trackpad.New(trackpadInput)
	if _, err := trackpadService.Refresh(); err != nil {
		log.Printf("trackpad permission refresh failed: %v", err)
	}
	app.RegisterService(application.NewService(service.NewTrackpad(trackpadInput)))

	// Start the HTTP service before the UI runs. Binding happens here rather
	// than in a goroutine so a port conflict fails fast.
	httpServer := server.New(httpAddr, api.NewRouter(assetHandler, api.Deps{
		AdBlock:       adblockService,
		Subscriptions: subscriptionService,
		Chat:          chatHub,
		ChatFiles:     chatFiles,
		Trackpad:      trackpadService,
		LANHost:       localnet.IPv4,
	}))
	if err := httpServer.Start(); err != nil {
		log.Fatalf("failed to start http server: %v", err)
	}
	// 端口互斥证明没有别的实例还在提供文件，此时清理旧实例目录是安全的。
	if err := fileStore.RemoveOtherInstances(); err != nil {
		log.Printf("failed to clean old file instances: %v", err)
	}

	// Stop the HTTP service when the app quits. Wails runs shutdown hooks
	// synchronously on the main thread, so the port is free before the process
	// exits.
	shutdownHTTP := func() {
		// 停止中的下载保留 .part，下次点下载可以续传。
		downloader.Close()
		// WebSocket 连接是 hijack 的，http.Server.Shutdown 既不等也不关。
		// 先让 Hub 发关闭帧，留 100ms 给帧发出，再关 HTTP。
		if err := trackpadService.Close(); err != nil {
			log.Printf("failed to close trackpad service: %v", err)
		}
		chatHub.Close()
		time.Sleep(100 * time.Millisecond)

		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(ctx); err != nil {
			log.Printf("failed to shut down http server: %v", err)
		}
		if err := fileStore.RemoveInstance(); err != nil {
			log.Printf("failed to remove file instance dir: %v", err)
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

// fileStoreRoot 返回共享文件的根目录；进程启动后在其中建自己的实例子目录。
func fileStoreRoot() string {
	dir, err := os.UserCacheDir()
	if err != nil {
		log.Printf("cannot locate cache dir, shared files fall back to temp: %v", err)
		dir = os.TempDir()
	}
	return filepath.Join(dir, "Unfurl", "files")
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
