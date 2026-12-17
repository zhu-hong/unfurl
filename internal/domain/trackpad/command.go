// Package trackpad 持有触摸板输入命令的类型和校验规则，不依赖网络或系统 API。
package trackpad

import (
	"fmt"
	"math"
	"strings"
)

const (
	// MaxDelta 是一条消息里单个方向的位移上限。
	MaxDelta = 4096
	// MaxTextUTF16 是一次文字输入允许的最大 UTF-16 单元数。
	MaxTextUTF16 = 2000
)

type CommandType string

const (
	CommandMove   CommandType = "move"
	CommandScroll CommandType = "scroll"
	CommandZoom   CommandType = "zoom"
	CommandClick  CommandType = "click"
	CommandDown   CommandType = "down"
	CommandUp     CommandType = "up"
	CommandText   CommandType = "text"
	CommandKey    CommandType = "key"
)

type Button string

const (
	ButtonLeft   Button = "left"
	ButtonRight  Button = "right"
	ButtonMiddle Button = "middle"
)

// Command 是触摸板页面发给 Mac 的一条输入命令。
type Command struct {
	Type   CommandType
	DX     float64
	DY     float64
	Button Button
	Text   string
	Key    string
}

// Validate 检查命令字段是否完整且只包含该类型允许的字段。
func Validate(c Command) error {
	switch c.Type {
	case CommandMove, CommandScroll:
		if c.Button != "" || c.Text != "" || c.Key != "" {
			return fmt.Errorf("%s 不接受按钮、文字或键", c.Type)
		}
		if math.IsNaN(c.DX) || math.IsInf(c.DX, 0) ||
			math.IsNaN(c.DY) || math.IsInf(c.DY, 0) {
			return fmt.Errorf("%s 的位移必须是有限数", c.Type)
		}
		if math.Abs(c.DX) > MaxDelta || math.Abs(c.DY) > MaxDelta {
			return fmt.Errorf("%s 的位移超过 %d", c.Type, MaxDelta)
		}
	case CommandZoom:
		if c.Button != "" || c.Text != "" || c.Key != "" {
			return fmt.Errorf("zoom 不接受按钮、文字或键")
		}
		if c.DX != 0 {
			return fmt.Errorf("zoom 不接受横向位移")
		}
		if math.IsNaN(c.DY) || math.IsInf(c.DY, 0) {
			return fmt.Errorf("zoom 的位移必须是有限数")
		}
		if math.Abs(c.DY) > MaxDelta {
			return fmt.Errorf("zoom 的位移超过 %d", MaxDelta)
		}
	case CommandClick, CommandDown, CommandUp:
		if !validButton(c.Button) {
			return fmt.Errorf("不支持的鼠标键 %q", c.Button)
		}
		if c.Text != "" || c.Key != "" {
			return fmt.Errorf("%s 不接受文字或键", c.Type)
		}
		if c.DX != 0 || c.DY != 0 {
			return fmt.Errorf("%s 不接受位移", c.Type)
		}
	case CommandText:
		if c.Button != "" || c.Key != "" {
			return fmt.Errorf("text 不接受按钮或键")
		}
		if c.DX != 0 || c.DY != 0 {
			return fmt.Errorf("text 不接受位移")
		}
		if c.Text == "" {
			return fmt.Errorf("text 不能为空")
		}
		if strings.ContainsRune(c.Text, '\x00') {
			return fmt.Errorf("text 包含 NUL 字符")
		}
		if UTF16Length(c.Text) > MaxTextUTF16 {
			return fmt.Errorf("text 超过 %d 个 UTF-16 单元", MaxTextUTF16)
		}
	case CommandKey:
		if c.Button != "" || c.Text != "" {
			return fmt.Errorf("key 不接受按钮或文字")
		}
		if c.DX != 0 || c.DY != 0 {
			return fmt.Errorf("key 不接受位移")
		}
		if !validKey(c.Key) {
			return fmt.Errorf("不支持的键 %q", c.Key)
		}
	default:
		return fmt.Errorf("不支持的命令类型 %q", c.Type)
	}
	return nil
}

func validKey(key string) bool {
	switch key {
	case "enter", "backspace":
		return true
	default:
		return false
	}
}

func validButton(button Button) bool {
	switch button {
	case ButtonLeft, ButtonRight, ButtonMiddle:
		return true
	default:
		return false
	}
}
