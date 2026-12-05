package service

import "local/unfurl/internal/usecase/adblock"

// PlayerService 是外部播放器的 Wails 边界。HTTP 接口不再暴露打开播放器的能力，
// 只有 Wails 窗口通过 binding 调用。
type PlayerService struct {
	player *adblock.Service
}

// NewPlayer builds the player service.
func NewPlayer(player *adblock.Service) *PlayerService {
	return &PlayerService{player: player}
}

// OpenInIINA hands an http(s) URL to the platform player.
func (s *PlayerService) OpenInIINA(rawURL string) error {
	return s.player.Open(rawURL)
}
