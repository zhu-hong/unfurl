//go:build !windows && (!darwin || !cgo)

package tray

// platformVersion has no OS version source in these builds; appVersion falls
// back to "dev".
func platformVersion() string { return "" }
