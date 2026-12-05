//go:build darwin

// Package player opens a stream in an external video player.
package player

import (
	"fmt"
	"os/exec"
	"time"

	"local/unfurl/internal/usecase/adblock"
)

// Launcher starts IINA, the player this app targets.
type Launcher struct {
	// onClosed 在 IINA 的窗口全部消失后回调，用来把 Unfurl 窗口提回前面。
	onClosed func()
}

// New builds the macOS launcher. onClosed is optional.
func New(onClosed ...func()) *Launcher {
	launcher := &Launcher{}
	if len(onClosed) > 0 {
		launcher.onClosed = onClosed[0]
	}
	return launcher
}

// Open hands rawURL to IINA through LaunchServices. A missing IINA makes `open`
// fail, which surfaces as ErrPlayerUnavailable so the UI can say so.
func (l *Launcher) Open(rawURL string) error {
	if err := exec.Command("open", "-a", "IINA", rawURL).Run(); err != nil {
		return fmt.Errorf("%w: %v", adblock.ErrPlayerUnavailable, err)
	}
	if l.onClosed != nil {
		go l.watchClosed()
	}
	return nil
}

// watchClosed 每秒看一次 IINA 还有没有窗口。必须至少见过一次窗口，
// 避免 IINA 启动慢时把 Unfurl 提前提到前面；窗口全部消失后回调。
func (l *Launcher) watchClosed() {
	seen := false
	deadline := time.Now().Add(30 * time.Second)
	for {
		time.Sleep(time.Second)
		count := iinaWindowCount()
		if count > 0 {
			seen = true
			continue
		}
		if seen && count == 0 {
			l.onClosed()
			return
		}
		if !seen && time.Now().After(deadline) {
			return
		}
	}
}
