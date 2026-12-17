package input

import "testing"

func TestClampToSingleDisplay(t *testing.T) {
	displays := []displayRect{{minX: 0, minY: 0, maxX: 100, maxY: 50}}
	cases := []struct {
		x, y         float64
		wantX, wantY float64
	}{
		{50, 25, 50, 25},
		{150, 80, 99, 49},
		{-10, -10, 0, 0},
		{100, 50, 99, 49},
	}
	for _, tc := range cases {
		gotX, gotY := clampToDisplays(tc.x, tc.y, displays)
		if gotX != tc.wantX || gotY != tc.wantY {
			t.Errorf("clamp(%v, %v) = (%v, %v), want (%v, %v)", tc.x, tc.y, gotX, gotY, tc.wantX, tc.wantY)
		}
	}
}

func TestClampToMultipleDisplaysPicksNearest(t *testing.T) {
	displays := []displayRect{
		{minX: 0, minY: 0, maxX: 100, maxY: 100},
		{minX: 200, minY: 0, maxX: 400, maxY: 100},
	}
	if gotX, gotY := clampToDisplays(180, 20, displays); gotX != 200 || gotY != 20 {
		t.Fatalf("clamp by left display = (%v, %v), want (200, 20)", gotX, gotY)
	}
	if gotX, gotY := clampToDisplays(80, 120, displays); gotX != 80 || gotY != 99 {
		t.Fatalf("clamp into first display = (%v, %v), want (80, 99)", gotX, gotY)
	}
}

func TestClampWithoutDisplaysKeepsPoint(t *testing.T) {
	if gotX, gotY := clampToDisplays(1234.5, -678.5, nil); gotX != 1234.5 || gotY != -678.5 {
		t.Fatalf("clamp without displays = (%v, %v)", gotX, gotY)
	}
}
