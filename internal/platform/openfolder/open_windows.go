//go:build windows

// Package openfolder reveals a directory in the platform file manager.
package openfolder

import (
	"fmt"
	"os/exec"
)

// Open reveals dir in File Explorer. explorer.exe can exit non-zero even when
// it accepted the path, so start it and release the process handle instead of
// waiting for its exit code.
func Open(dir string) error {
	cmd := exec.Command("explorer.exe", dir)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("open folder: %w", err)
	}
	return cmd.Process.Release()
}
