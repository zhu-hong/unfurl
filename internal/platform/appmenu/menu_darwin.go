//go:build darwin && !server

// Package appmenu 注册 macOS 系统菜单栏。托盘菜单归 tray 包管，不在这里。
package appmenu

import "github.com/wailsapp/wails/v3/pkg/application"

// Setup 注册标准应用菜单：App（关于、隐藏、退出）、File（关闭窗口）、
// Edit（撤销、复制粘贴等原生编辑动作）、View（缩放、全屏）和 Window。
//
// 菜单项用 Wails 的角色实现，快捷键和响应链都交给 AppKit，不自己转发。
// Reload 在正式构建里也保留；Force Reload 和开发者工具只出现在 dev 构建里
// （见 menu_darwin_dev.go）。
func Setup(app *application.App) {
	menu := app.Menu.New()
	menu.AddRole(application.AppMenu)
	menu.AddRole(application.FileMenu)
	menu.AddRole(application.EditMenu)

	viewMenu := menu.AddSubmenu("View")
	viewMenu.AddRole(application.Reload)
	addDevelopmentItems(viewMenu)
	viewMenu.AddRole(application.ResetZoom)
	viewMenu.AddRole(application.ZoomIn)
	viewMenu.AddRole(application.ZoomOut)
	viewMenu.AddSeparator()
	viewMenu.AddRole(application.ToggleFullscreen)

	menu.AddRole(application.WindowMenu)
	app.Menu.Set(menu)
}
