package service

import "local/unfurl/internal/platform/input"

// TrackpadService 是触摸板的 Wails 边界。打开系统设置不暴露成 HTTP 接口。
type TrackpadService struct {
	input *input.System
}

// NewTrackpad 构建触摸板服务。
func NewTrackpad(system *input.System) *TrackpadService {
	return &TrackpadService{input: system}
}

// OpenAccessibilitySettings 请求辅助功能授权并打开 macOS 系统设置。
func (s *TrackpadService) OpenAccessibilitySettings() error {
	return s.input.OpenAccessibilitySettings()
}
