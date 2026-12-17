package input

import (
	"math"
	"time"
)

// clickSlop 是两次点击仍算同一次连击的位置容差（屏幕点）。
const clickSlop = 4.0

type clickRecord struct {
	at    time.Time
	x     float64
	y     float64
	count int64
}

type clickCounter struct {
	records map[string]clickRecord
}

// next 按系统双击间隔和位置返回本次点击的 clickState。
func (c *clickCounter) next(button string, x, y float64, at time.Time, interval time.Duration) int64 {
	count := int64(1)
	if previous, ok := c.records[button]; ok {
		elapsed := at.Sub(previous.at)
		if elapsed >= 0 && elapsed <= interval &&
			math.Abs(x-previous.x) <= clickSlop &&
			math.Abs(y-previous.y) <= clickSlop {
			count = previous.count + 1
		}
	}
	if c.records == nil {
		c.records = make(map[string]clickRecord)
	}
	c.records[button] = clickRecord{at: at, x: x, y: y, count: count}
	return count
}

func (c *clickCounter) reset(button string) {
	delete(c.records, button)
}
