package service

import (
	"fmt"
	"net/url"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"

	"local/unfurl/internal/usecase/adblock"
)

// playerWindowName 是内置播放器窗口的固定名字：再次播放只换地址并聚焦，
// 不新开窗口。窗口关掉后 Wails 会把它从窗口管理器里移除。
const playerWindowName = "player"

// PlayerService 是播放器相关的 Wails 边界。HTTP 接口不暴露这些能力，
// 只有 Wails 窗口通过 binding 调用。
type PlayerService struct {
	player *adblock.Service
	app    *application.App
}

// NewPlayer builds the player service.
func NewPlayer(player *adblock.Service, app *application.App) *PlayerService {
	return &PlayerService{player: player, app: app}
}

// OpenInIINA hands an http(s) URL to the platform player.
func (s *PlayerService) OpenInIINA(rawURL string) error {
	return s.player.Open(rawURL)
}

// OpenPlayerWindow opens the built-in player in a titleless window. The window
// starts at a medium size while the page loads; the page itself resizes to the
// video once metadata is available.
func (s *PlayerService) OpenPlayerWindow(rawURL string) error {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return fmt.Errorf("%w: invalid player url", adblock.ErrBadURL)
	}

	target := "/player.html?url=" + url.QueryEscape(parsed.String())

	if existing, ok := s.app.Window.Get(playerWindowName); ok && existing != nil {
		existing.SetURL(target)
		existing.UnMinimise()
		existing.Focus()
		return nil
	}

	options := application.WebviewWindowOptions{
		Name:            playerWindowName,
		Title:           "",
		Width:           720,
		Height:          405,
		MinWidth:        480,
		MinHeight:       270,
		URL:             target,
		Frameless:       true,
		InitialPosition: application.WindowCentered,
		BackgroundColour: application.NewRGB(
			0, 0, 0,
		),
		Mac: application.MacWindow{
			Backdrop: application.MacBackdropNormal,
			// 播放器始终暗色。
			Appearance: application.NSAppearanceNameDarkAqua,
		},
	}

	if s.app.Window.NewWithOptions(options) == nil {
		return fmt.Errorf("create player window failed")
	}
	return nil
}
