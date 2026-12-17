//go:build darwin && !server && production && !devtools

package appmenu

import "github.com/wailsapp/wails/v3/pkg/application"

// addDevelopmentItems 在正式构建里不添加任何项：Force Reload 和开发者工具
// 不该出现在发布版里。
func addDevelopmentItems(*application.Menu) {}
