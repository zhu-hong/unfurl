package input

import "testing"

func TestAllOnlineDisplaysAsleep(t *testing.T) {
	cases := []struct {
		name       string
		online     int
		asleep     int
		wantAsleep bool
	}{
		{name: "no display", online: 0, asleep: 0, wantAsleep: false},
		{name: "one display awake", online: 2, asleep: 1, wantAsleep: false},
		{name: "all displays awake", online: 2, asleep: 0, wantAsleep: false},
		{name: "all displays asleep", online: 2, asleep: 2, wantAsleep: true},
		{name: "single display asleep", online: 1, asleep: 1, wantAsleep: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := allOnlineDisplaysAsleep(tc.online, tc.asleep); got != tc.wantAsleep {
				t.Fatalf("allOnlineDisplaysAsleep(%d, %d) = %v, want %v",
					tc.online, tc.asleep, got, tc.wantAsleep)
			}
		})
	}
}
