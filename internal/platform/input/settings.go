package input

const (
	accessibilityURLModern = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility"
	accessibilityURLLegacy = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
)

// settingsURLForVersion 按系统版本选择辅助功能设置页地址。
// macOS 13 起设置应用换了隐私扩展标识，12 及更早仍用旧地址。
func settingsURLForVersion(version string) string {
	major := 0
	for i := 0; i < len(version); i++ {
		if version[i] == '.' {
			break
		}
		if version[i] < '0' || version[i] > '9' {
			return accessibilityURLModern
		}
		major = major*10 + int(version[i]-'0')
	}
	if major > 0 && major < 13 {
		return accessibilityURLLegacy
	}
	return accessibilityURLModern
}
