package input

import "math"

// displayRect 是一个显示器在全局坐标系里的有效范围，右下边界不含。
type displayRect struct {
	minX, minY, maxX, maxY float64
}

// clampToDisplays 把合成事件坐标夹到最近的显示器范围。
// 光标落在显示器间隙时选距离最近的矩形，避免坐标留在屏幕外导致 Dock 不响应。
func clampToDisplays(x, y float64, displays []displayRect) (float64, float64) {
	if len(displays) == 0 {
		return x, y
	}

	bestX, bestY := x, y
	bestDistance := math.Inf(1)
	for _, display := range displays {
		clampedX := math.Min(math.Max(x, display.minX), display.maxX-1)
		clampedY := math.Min(math.Max(y, display.minY), display.maxY-1)
		dx := x - clampedX
		dy := y - clampedY
		distance := dx*dx + dy*dy
		if distance < bestDistance {
			bestX, bestY, bestDistance = clampedX, clampedY, distance
		}
	}
	return bestX, bestY
}
