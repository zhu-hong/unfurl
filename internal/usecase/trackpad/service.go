// Package trackpad 管理触摸板的权限状态、单控制器会话和输入注入。
package trackpad

import (
	"errors"
	"fmt"
	"sync"
	"unicode/utf8"

	domaintrackpad "local/unfurl/internal/domain/trackpad"
)

var (
	// ErrNotRunning 表示控制服务未启动，通常因为缺少辅助功能权限。
	ErrNotRunning = errors.New("trackpad control service is not running")
	// ErrSuperseded 表示当前连接已经被新的控制器接管。
	ErrSuperseded = errors.New("trackpad controller was superseded")
	// ErrControlled 表示控制权正在被另一个连接占用。
	ErrControlled = errors.New("trackpad is controlled by another device")
)

// 关闭码使用 WebSocket 标准范围和私有应用范围。
const (
	CloseGoingAway  = 1001
	CloseReplaced   = 4003
	ClosePermission = 4004
	CloseControlled = 4005
)

// Input 是平台提供的输入注入和权限能力。
type Input interface {
	Supported() bool
	Trusted() bool
	OpenAccessibilitySettings() error
	AllDisplaysAsleep() (bool, error)
	DeclareUserActivity() error
	MoveRelative(dx, dy int) error
	Scroll(dx, dy int) error
	Zoom(dy int) error
	Click(button string) error
	MouseDown(button string) error
	MouseUp(button string) error
	TypeText(chunks [][]uint16) error
	KeyTap(key string) error
}

// Conn 是当前控制会话的写侧；Send 不阻塞，Close 负责让旧连接退出读循环。
type Conn interface {
	Send(payload []byte) error
	Close(code int, reason string)
}

// Status 是权限和运行状态，不包含任何窗口里的临时输入状态。
type Status struct {
	Supported bool
	Trusted   bool
	Running   bool
}

// Ack 是文字和按键注入成功后返回给传输层的确认信息；
// Awake 表示这次输入只用于唤醒显示器，没有实际注入。
type Ack struct {
	TextChars int
	Key       string
	Awake     bool
}

type session struct {
	id   uint64
	conn Conn
}

// Service 拥有唯一的控制会话和输入注入状态，所有部分注入都在同一把锁下串行化。
type Service struct {
	mu      sync.Mutex
	input   Input
	status  Status
	current *session

	nextSession  uint64
	moveX        float64
	moveY        float64
	scrollX      float64
	scrollY      float64
	zoomY        float64
	pressed      map[domaintrackpad.Button]bool
	displaySleep *displaySleepGate
}

// New 创建服务，但不检查权限。启动时需显式调用一次 Refresh。
func New(input Input) *Service {
	return &Service{
		input:        input,
		status:       Status{Supported: input.Supported()},
		pressed:      make(map[domaintrackpad.Button]bool),
		displaySleep: newDisplaySleepGate(input),
	}
}

// Refresh 重新检查权限，并启动或停止输入注入。它只在有人显式触发检查时调用。
func (s *Service) Refresh() (Status, error) {
	s.mu.Lock()
	supported := s.input.Supported()
	trusted := supported && s.input.Trusted()
	s.status.Supported = supported
	s.status.Trusted = trusted

	var releaseErr error
	var previous *session
	if trusted && !s.status.Running {
		s.status.Running = true
		s.resetMotionLocked()
	}
	if !trusted && s.status.Running {
		s.status.Running = false
		previous = s.current
		s.current = nil
		releaseErr = s.releaseAllLocked()
		s.resetMotionLocked()
	}
	status := s.status
	s.mu.Unlock()

	if previous != nil {
		previous.conn.Close(ClosePermission, "permission required")
	}
	return status, releaseErr
}

// Status 返回最近一次检查后的状态，不重新读取系统权限。
func (s *Service) Status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status
}

// Supported 表示当前平台是否有触摸板实现。
func (s *Service) Supported() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status.Supported
}

// Join 让新连接成为当前控制器。没有 takeover 时，已有控制者会拒绝新连接，
// 不释放按键也不关闭旧连接；只有显式 takeover 才直接替换。
func (s *Service) Join(conn Conn, takeover bool) (uint64, error) {
	s.mu.Lock()
	if !s.status.Running {
		s.mu.Unlock()
		return 0, ErrNotRunning
	}

	previous := s.current
	if previous != nil && !takeover {
		s.mu.Unlock()
		return 0, ErrControlled
	}
	if err := s.releaseAllLocked(); err != nil {
		s.mu.Unlock()
		return 0, fmt.Errorf("释放旧控制器的按键失败：%w", err)
	}
	s.nextSession++
	s.current = &session{id: s.nextSession, conn: conn}
	s.resetMotionLocked()
	id := s.nextSession
	s.mu.Unlock()

	if previous != nil {
		previous.conn.Close(CloseReplaced, "replaced by another controller")
	}
	return id, nil
}

// Leave 只在离开的连接仍是当前控制器时释放按键。
func (s *Service) Leave(id uint64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current == nil || s.current.id != id {
		return nil
	}
	s.current = nil
	err := s.releaseAllLocked()
	s.resetMotionLocked()
	return err
}

// Handle 执行一条已经过协议边界校验的命令。
func (s *Service) Handle(id uint64, command domaintrackpad.Command) (Ack, error) {
	if err := domaintrackpad.Validate(command); err != nil {
		return Ack{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.status.Running || s.current == nil || s.current.id != id {
		return Ack{}, ErrSuperseded
	}
	if s.displaySleep.shouldSuppressInput() {
		s.resetMotionLocked()
		return Ack{Awake: true}, nil
	}

	switch command.Type {
	case domaintrackpad.CommandMove:
		s.moveX += command.DX
		s.moveY += command.DY
		return Ack{}, s.flushMoveLocked()
	case domaintrackpad.CommandScroll:
		s.scrollX += command.DX
		s.scrollY += command.DY
		return Ack{}, s.flushScrollLocked()
	case domaintrackpad.CommandZoom:
		s.zoomY += command.DY
		return Ack{}, s.flushZoomLocked()
	case domaintrackpad.CommandClick:
		return Ack{}, s.input.Click(string(command.Button))
	case domaintrackpad.CommandDown:
		if s.pressed[command.Button] {
			return Ack{}, nil
		}
		if err := s.input.MouseDown(string(command.Button)); err != nil {
			return Ack{}, err
		}
		s.pressed[command.Button] = true
		return Ack{}, nil
	case domaintrackpad.CommandUp:
		if !s.pressed[command.Button] {
			return Ack{}, nil
		}
		delete(s.pressed, command.Button)
		return Ack{}, s.input.MouseUp(string(command.Button))
	case domaintrackpad.CommandText:
		chunks := domaintrackpad.SplitText(command.Text, domaintrackpad.MaxTextChunkUTF16)
		if err := s.input.TypeText(chunks); err != nil {
			return Ack{}, err
		}
		return Ack{TextChars: utf8.RuneCountInString(command.Text)}, nil
	case domaintrackpad.CommandKey:
		if err := s.input.KeyTap(command.Key); err != nil {
			return Ack{}, err
		}
		return Ack{Key: command.Key}, nil
	default:
		return Ack{}, fmt.Errorf("不支持的命令类型 %q", command.Type)
	}
}

// Close 停止服务并释放当前控制器按住的鼠标键。
func (s *Service) Close() error {
	s.mu.Lock()
	s.status.Running = false
	previous := s.current
	s.current = nil
	err := s.releaseAllLocked()
	s.resetMotionLocked()
	s.mu.Unlock()

	if previous != nil {
		previous.conn.Close(CloseGoingAway, "going away")
	}
	return err
}

func (s *Service) flushMoveLocked() error {
	dx, dy := int(s.moveX), int(s.moveY)
	if dx == 0 && dy == 0 {
		return nil
	}
	s.moveX -= float64(dx)
	s.moveY -= float64(dy)
	return s.input.MoveRelative(dx, dy)
}

func (s *Service) flushScrollLocked() error {
	dx, dy := int(s.scrollX), int(s.scrollY)
	if dx == 0 && dy == 0 {
		return nil
	}
	s.scrollX -= float64(dx)
	s.scrollY -= float64(dy)
	return s.input.Scroll(dx, dy)
}

func (s *Service) flushZoomLocked() error {
	dy := int(s.zoomY)
	if dy == 0 {
		return nil
	}
	s.zoomY -= float64(dy)
	return s.input.Zoom(dy)
}

func (s *Service) releaseAllLocked() error {
	var errs []error
	for _, button := range []domaintrackpad.Button{
		domaintrackpad.ButtonLeft,
		domaintrackpad.ButtonRight,
		domaintrackpad.ButtonMiddle,
	} {
		if !s.pressed[button] {
			continue
		}
		if err := s.input.MouseUp(string(button)); err != nil {
			errs = append(errs, fmt.Errorf("释放鼠标键 %s：%w", button, err))
		}
		delete(s.pressed, button)
	}
	return errors.Join(errs...)
}

func (s *Service) resetMotionLocked() {
	s.moveX = 0
	s.moveY = 0
	s.scrollX = 0
	s.scrollY = 0
	s.zoomY = 0
}
