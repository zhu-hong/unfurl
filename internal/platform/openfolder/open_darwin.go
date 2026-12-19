//go:build darwin

// Package openfolder reveals a directory in the platform file manager.
package openfolder

import (
	"fmt"
	"os/exec"
)

// Open reveals dir in Finder.
func Open(dir string) error {
	if err := exec.Command("open", dir).Run(); err != nil {
		return fmt.Errorf("open folder: %w", err)
	}
	return nil
}
