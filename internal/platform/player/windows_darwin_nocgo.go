//go:build darwin && !cgo

package player

// iinaWindowCount 在无 cgo 的 macOS 构建里不可用；关闭检测直接放弃。
func iinaWindowCount() int {
	return -1
}
