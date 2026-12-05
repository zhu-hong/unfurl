//go:build !darwin || (production && !devtools)

package devtools

// Enable is a no-op where the WebKit inspector is unavailable.
func Enable() {}

// Toggle is a no-op where the WebKit inspector is unavailable.
func Toggle() {}

// HideInspectorWindow is a no-op where there is no inspector window.
func HideInspectorWindow() {}
