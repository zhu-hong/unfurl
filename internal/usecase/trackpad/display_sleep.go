package trackpad

import (
	"log/slog"
	"time"
)

const (
	// 一次手势的输入帧之间可能只隔一个动画帧；超过这个间隔才算新的操作。
	displayInputBurstGap = 300 * time.Millisecond
	// 显示器仍未唤醒时，最多每秒重试一次用户活动声明。
	displayWakeRetryInterval = time.Second
)

// displaySleepGate 只在所有在线显示器都睡眠时丢弃输入，用于唤醒显示器。
// 输入本身就是用户活动，所以第一段输入只唤醒屏幕并先不注入，避免唤醒手势
// 顺手点到刚亮起的界面；等输入中断后再恢复正常控制。交互语义参考 macpad
// （MIT），许可声明见同目录 MACPAD_LICENSE.md。
type displaySleepGate struct {
	allAsleep           func() (bool, error)
	declareUserActivity func() error
	now                 func() time.Time
	warn                func(message string, args ...any)

	lastInputAt   time.Time
	lastDeclareAt time.Time
	suppressing   bool
}

func newDisplaySleepGate(input Input) *displaySleepGate {
	return &displaySleepGate{
		allAsleep:           input.AllDisplaysAsleep,
		declareUserActivity: input.DeclareUserActivity,
		now:                 time.Now,
		warn:                slog.Warn,
	}
}

func (g *displaySleepGate) shouldSuppressInput() bool {
	now := g.now()
	freshBurst := g.lastInputAt.IsZero() ||
		now.Sub(g.lastInputAt) >= displayInputBurstGap
	g.lastInputAt = now
	if !freshBurst {
		return g.suppressing
	}

	asleep, err := g.allAsleep()
	if err != nil {
		g.warn("读取显示器睡眠状态失败", "err", err)
		asleep = false
	}
	if !asleep {
		g.suppressing = false
		g.lastDeclareAt = time.Time{}
		return false
	}

	g.suppressing = true
	if g.lastDeclareAt.IsZero() ||
		now.Sub(g.lastDeclareAt) >= displayWakeRetryInterval {
		g.lastDeclareAt = now
		if err := g.declareUserActivity(); err != nil {
			g.warn("声明显示器用户活动失败", "err", err)
		}
	}
	return true
}
