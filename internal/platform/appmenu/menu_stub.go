//go:build !darwin || server

package appmenu

import "github.com/wailsapp/wails/v3/pkg/application"

// Setup 在非 macOS 平台上是空实现：Windows 没有全局应用菜单，菜单只存在于
// 托盘和窗口内。
func Setup(*application.App) {}
