//go:build darwin && !server && (!production || devtools)

package appmenu

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"local/unfurl/internal/platform/devtools"
)

// addDevelopmentItems 在 View 菜单顶部补上开发时才用得上的项。Reload 不在这里，
// 正式构建也保留（见 menu_darwin.go）。项目里的“Toggle Developer Tools”沿用
// devtools 的实机修复，Wails 自带的那份在 macOS 26 上是空操作。
func addDevelopmentItems(menu *application.Menu) {
	menu.AddRole(application.ForceReload)
	menu.Add("Toggle Developer Tools").
		SetAccelerator("Alt+Command+I").
		OnClick(func(*application.Context) {
			devtools.Toggle()
		})
	menu.AddSeparator()
}
