//go:build !darwin || !cgo

// Package input 在非 macOS 或没有 cgo 的构建里提供空实现。
package input

import "errors"

var errUnsupported = errors.New("触摸板只支持 macOS")

// System 是空实现，不提供任何输入注入。
type System struct{}

// New 构建空实现。
func New() *System {
	return &System{}
}

func (*System) Supported() bool { return false }

func (*System) Trusted() bool { return false }

func (*System) OpenAccessibilitySettings() error { return errUnsupported }

func (*System) AllDisplaysAsleep() (bool, error) { return false, nil }

func (*System) DeclareUserActivity() error { return errUnsupported }

func (*System) MoveRelative(int, int) error { return errUnsupported }

func (*System) Scroll(int, int) error { return errUnsupported }

func (*System) Zoom(int) error { return errUnsupported }

func (*System) Click(string) error { return errUnsupported }

func (*System) MouseDown(string) error { return errUnsupported }

func (*System) MouseUp(string) error { return errUnsupported }

func (*System) TypeText([][]uint16) error { return errUnsupported }

func (*System) KeyTap(string) error { return errUnsupported }
