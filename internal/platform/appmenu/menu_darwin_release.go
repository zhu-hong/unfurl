//go:build darwin && !server && production && !devtools

package appmenu

import "github.com/wailsapp/wails/v3/pkg/application"

// addDevelopmentItems 在正式构建里不添加任何项：Reload 会丢掉页面状态，
// 开发者工具不该出现在发布版里。
func addDevelopmentItems(*application.Menu) {}
