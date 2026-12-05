//go:build darwin

// Package player opens a stream in an external video player.
package player

import (
	"fmt"
	"os/exec"

	"local/unfurl/internal/usecase/hlsfilter"
)

// Launcher starts IINA, the player this app targets.
type Launcher struct{}

// New builds the macOS launcher.
func New() *Launcher {
	return &Launcher{}
}

// Open hands rawURL to IINA through LaunchServices. A missing IINA makes `open`
// fail, which surfaces as ErrPlayerUnavailable so the UI can say so.
func (*Launcher) Open(rawURL string) error {
	if err := exec.Command("open", "-a", "IINA", rawURL).Run(); err != nil {
		return fmt.Errorf("%w: %v", hlsfilter.ErrPlayerUnavailable, err)
	}
	return nil
}
