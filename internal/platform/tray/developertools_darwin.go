//go:build darwin && !production

package tray

import (
	"github.com/wailsapp/wails/v3/pkg/application"

	"local/unfurl/internal/platform/devtools"
)

// addDeveloperToolsItem adds the inspector toggle that the View menu used to
// provide. With no menu bar in dev, the tray is the only entry point.
func addDeveloperToolsItem(menu *application.Menu) {
	menu.Add("开发者工具").OnClick(func(*application.Context) {
		devtools.Toggle()
	})
}
