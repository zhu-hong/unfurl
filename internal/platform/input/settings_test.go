package input

import "testing"

func TestSettingsURLForVersion(t *testing.T) {
	const (
		oldURL = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
		newURL = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility"
	)
	cases := []struct {
		version string
		want    string
	}{
		{"12.7.6", oldURL},
		{"13.0", newURL},
		{"27.3", newURL},
		{"", newURL},
		{"unknown", newURL},
	}
	for _, tc := range cases {
		if got := settingsURLForVersion(tc.version); got != tc.want {
			t.Errorf("settingsURLForVersion(%q) = %q, want %q", tc.version, got, tc.want)
		}
	}
}
