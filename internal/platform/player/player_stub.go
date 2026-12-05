//go:build !darwin

// Package player opens a stream in an external video player.
package player

import (
	"fmt"

	"local/unfurl/internal/usecase/hlsfilter"
)

// Launcher is a placeholder on platforms without IINA.
type Launcher struct{}

// New builds the launcher.
func New() *Launcher {
	return &Launcher{}
}

// Open always reports that no player is available.
func (*Launcher) Open(string) error {
	return fmt.Errorf("%w: IINA is only available on macOS", hlsfilter.ErrPlayerUnavailable)
}
