//go:build darwin && cgo

// Package input 负责 macOS 的鼠标、滚轮、键盘注入和辅助功能权限。
package input

/*
#cgo LDFLAGS: -framework ApplicationServices

#include <ApplicationServices/ApplicationServices.h>
#include <stdint.h>
#include <unistd.h>

static CGEventSourceRef unfurlInputSource(void) {
	CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
	if (source != NULL) {
		CGEventSourceSetLocalEventsSuppressionInterval(source, 0.0);
	}
	return source;
}

static int unfurlInputCursorLocation(double *x, double *y) {
	CGEventRef event = CGEventCreate(NULL);
	if (event == NULL) {
		return -1;
	}
	CGPoint location = CGEventGetLocation(event);
	CFRelease(event);
	*x = location.x;
	*y = location.y;
	return 0;
}

static int unfurlInputDisplayRects(double *out, int capacity) {
	if (capacity > 32) {
		capacity = 32;
	}
	CGDirectDisplayID ids[32];
	uint32_t count = 0;
	if (CGGetActiveDisplayList((uint32_t)capacity, ids, &count) != kCGErrorSuccess) {
		return 0;
	}
	for (uint32_t i = 0; i < count; i++) {
		CGRect bounds = CGDisplayBounds(ids[i]);
		out[i * 4 + 0] = bounds.origin.x;
		out[i * 4 + 1] = bounds.origin.y;
		out[i * 4 + 2] = bounds.origin.x + bounds.size.width;
		out[i * 4 + 3] = bounds.origin.y + bounds.size.height;
	}
	return (int)count;
}

static int unfurlInputTrusted(void) {
	return AXIsProcessTrusted() ? 1 : 0;
}

static void unfurlInputRequestTrust(void) {
	const void *keys[] = { kAXTrustedCheckOptionPrompt };
	const void *values[] = { kCFBooleanTrue };
	CFDictionaryRef options = CFDictionaryCreate(kCFAllocatorDefault,
		keys, values, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
	if (options != NULL) {
		AXIsProcessTrustedWithOptions(options);
		CFRelease(options);
	}
}

static int unfurlInputPostMouse(CGEventType type, double x, double y, CGMouseButton button,
								long long eventNumber, long long clickState) {
	CGEventSourceRef source = unfurlInputSource();
	CGEventRef event = CGEventCreateMouseEvent(source, type, CGPointMake(x, y), button);
	if (event == NULL) {
		if (source != NULL) {
			CFRelease(source);
		}
		return -1;
	}
	CGEventSetIntegerValueField(event, kCGMouseEventNumber, eventNumber);
	CGEventSetIntegerValueField(event, kCGMouseEventClickState, clickState);
	CGEventPost(kCGHIDEventTap, event);
	CFRelease(event);
	if (source != NULL) {
		CFRelease(source);
	}
	return 0;
}

static int unfurlInputPostMoved(double x, double y) {
	return unfurlInputPostMouse(kCGEventMouseMoved, x, y, kCGMouseButtonLeft, 0, 0);
}

// buttonCode: 0 = left, 1 = right, 2 = other/middle.
// phase: 0 = down, 1 = dragged, 2 = up.
static int unfurlInputPostButton(int buttonCode, int phase, double x, double y,
								 long long eventNumber, long long clickState) {
	CGEventType type;
	CGMouseButton button;
	if (buttonCode == 1) {
		button = kCGMouseButtonRight;
		type = phase == 0 ? kCGEventRightMouseDown
			: (phase == 1 ? kCGEventRightMouseDragged : kCGEventRightMouseUp);
	} else if (buttonCode == 2) {
		button = kCGMouseButtonCenter;
		type = phase == 0 ? kCGEventOtherMouseDown
			: (phase == 1 ? kCGEventOtherMouseDragged : kCGEventOtherMouseUp);
	} else {
		button = kCGMouseButtonLeft;
		type = phase == 0 ? kCGEventLeftMouseDown
			: (phase == 1 ? kCGEventLeftMouseDragged : kCGEventLeftMouseUp);
	}
	return unfurlInputPostMouse(type, x, y, button, eventNumber, clickState);
}

static int unfurlInputPostScroll(int dx, int dy) {
	CGEventSourceRef source = unfurlInputSource();
	CGEventRef event = CGEventCreateScrollWheelEvent(source,
		kCGScrollEventUnitPixel, 2, (int32_t)dy, (int32_t)dx);
	if (event == NULL) {
		if (source != NULL) {
			CFRelease(source);
		}
		return -1;
	}
	CGEventPost(kCGHIDEventTap, event);
	CFRelease(event);
	if (source != NULL) {
		CFRelease(source);
	}
	return 0;
}

static int unfurlInputPostUnicode(const uint16_t *units, int length) {
	if (length <= 0) {
		return 0;
	}
	CGEventSourceRef source = unfurlInputSource();
	for (int down = 1; down >= 0; down--) {
		CGEventRef event = CGEventCreateKeyboardEvent(source, 0, down == 1);
		if (event == NULL) {
			if (source != NULL) {
				CFRelease(source);
			}
			return -1;
		}
		CGEventKeyboardSetUnicodeString(event, (UniCharCount)length, (const UniChar *)units);
		CGEventPost(kCGHIDEventTap, event);
		CFRelease(event);
		if (down == 1) {
			usleep(1000);
		}
	}
	if (source != NULL) {
		CFRelease(source);
	}
	return 0;
}

static int unfurlInputPostKeyCode(int keyCode) {
	CGEventSourceRef source = unfurlInputSource();
	for (int down = 1; down >= 0; down--) {
		CGEventRef event = CGEventCreateKeyboardEvent(source, (CGKeyCode)keyCode, down == 1);
		if (event == NULL) {
			if (source != NULL) {
				CFRelease(source);
			}
			return -1;
		}
		CGEventPost(kCGHIDEventTap, event);
		CFRelease(event);
		if (down == 1) {
			usleep(1000);
		}
	}
	if (source != NULL) {
		CFRelease(source);
	}
	return 0;
}
*/
import "C"

import (
	"errors"
	"fmt"
	"log/slog"
	"os/exec"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

const (
	maxDisplays      = 32
	textChunkPause   = 8 * time.Millisecond
	enterKeyCode     = 36
	buttonLeftCode   = 0
	buttonRightCode  = 1
	buttonMiddleCode = 2
	buttonPhaseDown  = 0
	buttonPhaseDrag  = 1
	buttonPhaseUp    = 2
)

type heldButton struct {
	eventNumber int64
	clickState  int64
}

// System 是 macOS 上的真实输入实现。
type System struct {
	mu        sync.Mutex
	pressed   map[string]heldButton
	nextEvent int64
}

// New 构建 macOS 输入实现。它不检查权限，也不主动弹授权框。
func New() *System {
	return &System{
		pressed:   make(map[string]heldButton),
		nextEvent: time.Now().UnixNano() / int64(time.Millisecond),
	}
}

func (*System) Supported() bool { return true }

func (*System) Trusted() bool { return C.unfurlInputTrusted() != 0 }

// OpenAccessibilitySettings 请求一次系统授权提示并打开对应设置页。
func (*System) OpenAccessibilitySettings() error {
	C.unfurlInputRequestTrust()

	version, err := unix.Sysctl("kern.osproductversion")
	if err != nil {
		slog.Warn("读取 macOS 版本失败，使用新版辅助功能设置地址", "err", err)
	}
	if err := exec.Command("open", settingsURLForVersion(version)).Run(); err != nil {
		return fmt.Errorf("打开辅助功能设置失败：%w", err)
	}
	return nil
}

func (s *System) MoveRelative(dx, dy int) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	x, y, err := cursorPosition()
	if err != nil {
		return err
	}
	x, y = clampToDisplays(x+float64(dx), y+float64(dy), activeDisplayRects())

	for _, button := range []struct {
		name string
		code int
	}{
		{"left", buttonLeftCode},
		{"right", buttonRightCode},
		{"middle", buttonMiddleCode},
	} {
		if press, ok := s.pressed[button.name]; ok {
			return postButton(button.code, buttonPhaseDrag, x, y, press.eventNumber, press.clickState)
		}
	}
	return postMoved(x, y)
}

func (s *System) Scroll(dx, dy int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if C.unfurlInputPostScroll(C.int(dx), C.int(dy)) != 0 {
		return errors.New("无法发送滚动事件")
	}
	return nil
}

func (s *System) Click(button string) error {
	code, ok := buttonCode(button)
	if !ok {
		return fmt.Errorf("不支持的鼠标键 %q", button)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	x, y, err := cursorPosition()
	if err != nil {
		return err
	}
	x, y = clampToDisplays(x, y, activeDisplayRects())
	s.nextEvent++
	if err := postButton(code, buttonPhaseDown, x, y, s.nextEvent, 1); err != nil {
		return err
	}
	return postButton(code, buttonPhaseUp, x, y, s.nextEvent, 1)
}

func (s *System) MouseDown(button string) error {
	code, ok := buttonCode(button)
	if !ok {
		return fmt.Errorf("不支持的鼠标键 %q", button)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if _, held := s.pressed[button]; held {
		return nil
	}
	x, y, err := cursorPosition()
	if err != nil {
		return err
	}
	x, y = clampToDisplays(x, y, activeDisplayRects())
	s.nextEvent++
	press := heldButton{eventNumber: s.nextEvent, clickState: 1}
	if err := postButton(code, buttonPhaseDown, x, y, press.eventNumber, press.clickState); err != nil {
		return err
	}
	s.pressed[button] = press
	return nil
}

func (s *System) MouseUp(button string) error {
	code, ok := buttonCode(button)
	if !ok {
		return fmt.Errorf("不支持的鼠标键 %q", button)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	press, held := s.pressed[button]
	if !held {
		return nil
	}
	delete(s.pressed, button)

	x, y, err := cursorPosition()
	if err != nil {
		return err
	}
	x, y = clampToDisplays(x, y, activeDisplayRects())
	return postButton(code, buttonPhaseUp, x, y, press.eventNumber, press.clickState)
}

func (s *System) TypeText(chunks [][]uint16) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i, chunk := range chunks {
		if len(chunk) == 0 {
			continue
		}
		if C.unfurlInputPostUnicode((*C.uint16_t)(unsafe.Pointer(&chunk[0])), C.int(len(chunk))) != 0 {
			return errors.New("无法发送文字输入事件")
		}
		if i < len(chunks)-1 {
			time.Sleep(textChunkPause)
		}
	}
	return nil
}

func (s *System) KeyTap(key string) error {
	if key != "enter" {
		return fmt.Errorf("不支持的键 %q", key)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if C.unfurlInputPostKeyCode(enterKeyCode) != 0 {
		return errors.New("无法发送回车事件")
	}
	return nil
}

func buttonCode(button string) (int, bool) {
	switch button {
	case "left":
		return buttonLeftCode, true
	case "right":
		return buttonRightCode, true
	case "middle":
		return buttonMiddleCode, true
	default:
		return -1, false
	}
}

func cursorPosition() (float64, float64, error) {
	var x, y C.double
	if C.unfurlInputCursorLocation(&x, &y) != 0 {
		return 0, 0, errors.New("无法读取光标位置")
	}
	return float64(x), float64(y), nil
}

func activeDisplayRects() []displayRect {
	var buffer [maxDisplays * 4]C.double
	count := int(C.unfurlInputDisplayRects(&buffer[0], C.int(maxDisplays)))
	if count <= 0 {
		return nil
	}
	if count > maxDisplays {
		count = maxDisplays
	}
	rects := make([]displayRect, 0, count)
	for i := 0; i < count; i++ {
		offset := i * 4
		rects = append(rects, displayRect{
			minX: float64(buffer[offset]),
			minY: float64(buffer[offset+1]),
			maxX: float64(buffer[offset+2]),
			maxY: float64(buffer[offset+3]),
		})
	}
	return rects
}

func postMoved(x, y float64) error {
	if C.unfurlInputPostMoved(C.double(x), C.double(y)) != 0 {
		return errors.New("无法发送光标移动事件")
	}
	return nil
}

func postButton(buttonCode, phase int, x, y float64, eventNumber, clickState int64) error {
	if C.unfurlInputPostButton(C.int(buttonCode), C.int(phase), C.double(x), C.double(y),
		C.longlong(eventNumber), C.longlong(clickState)) != 0 {
		return errors.New("无法发送鼠标按键事件")
	}
	return nil
}
