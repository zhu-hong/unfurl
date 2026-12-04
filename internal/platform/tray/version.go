package tray

// appVersion reports the version the platform build stamped into the app:
// CFBundleShortVersionString on macOS, the executable's version resource on
// Windows. Both come from build/config.yml via the Wails build assets, so the
// tray menu never needs a second version constant to keep in sync.
//
// Bare `go build` / `go run` binaries have neither, hence the "dev" fallback.
func appVersion() string {
	if version := platformVersion(); version != "" {
		return version
	}
	return "dev"
}
