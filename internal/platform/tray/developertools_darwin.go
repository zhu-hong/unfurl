//go:build darwin && !production

package tray

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"local/unfurl/internal/platform/devtools"
)

// addDeveloperToolsItem adds the inspector toggle that the View menu used to
// provide. With no menu bar in dev, the tray is the only entry point.
// raiseDeveloperToolsWindow 让已打开的独立 inspector 窗口跟应用窗口一起到最前。
func raiseDeveloperToolsWindow() {
	devtools.RaiseInspectorWindow()
}

// hideDeveloperToolsWindow 关闭应用窗口时一并关闭 inspector 窗口。
func hideDeveloperToolsWindow() {
	devtools.HideInspectorWindow()
}

func addDeveloperToolsItem(menu *application.Menu, window *application.WebviewWindow) {
	menu.Add("开发者工具").OnClick(func(*application.Context) {
		// 先按正常流程显示窗口（隐藏时带淡入），再补一次 Wails 的
		// Show，把 Hidden 状态归位。devtools 会直接 orderFront 应用
		// 窗口；如果 Wails 仍以为窗口 hidden，关闭按钮会被
		// windowShouldClose 忽略。
		show(window)
		window.Show()
		devtools.Toggle()
	})
}
