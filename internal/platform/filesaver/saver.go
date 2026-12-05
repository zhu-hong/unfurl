// Package filesaver writes exported playlists through the platform's native
// save dialog, so the user picks the path and both macOS and Windows behave
// the same.
package filesaver

import (
	"os"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Saver writes a file chosen in the save dialog.
type Saver struct{}

// New builds a Saver. It does not touch the application until Save is called.
func New() *Saver {
	return &Saver{}
}

// Save asks for a path and writes content there. An empty path means the user
// cancelled, which is not an error.
func (s *Saver) Save(suggestedName string, content []byte) (string, bool, error) {
	path, err := application.Get().Dialog.SaveFile().
		SetFilename(suggestedName).
		AddFilter("M3U 播放列表", "*.m3u").
		PromptForSingleSelection()
	if err != nil {
		return "", false, err
	}
	if path == "" {
		return "", true, nil
	}
	if err := os.WriteFile(path, content, 0o644); err != nil {
		return "", false, err
	}
	return path, false, nil
}
