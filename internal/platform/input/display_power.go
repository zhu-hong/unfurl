package input

// allOnlineDisplaysAsleep 表示至少有一块在线显示器，且它们全部处于睡眠状态。
// 没有在线显示器或还有任意一块在线显示器醒着时，都不进入唤醒门控。
func allOnlineDisplaysAsleep(online, asleep int) bool {
	return online > 0 && asleep == online
}
