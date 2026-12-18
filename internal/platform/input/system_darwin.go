//go:build darwin && cgo

// Package input 负责 macOS 的鼠标、滚轮、键盘注入、显示器睡眠状态和辅助功能权限。
package input

/*
#cgo LDFLAGS: -framework ApplicationServices

#include <ApplicationServices/ApplicationServices.h>
#include <dlfcn.h>
#include <math.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <unistd.h>

// macOS 27 的辅助功能缩放只接受显式标记的缩放事件；普通的合成
// Control+滚轮不会触发。55 和 28 是 CGEventTypes.h 里的私有字段
// kCGSEventTypeField 和 kCGSEventZoom，与 WebKit 的 CoreGraphicsTestSPI.h 一致。
#define UNFURL_CGEVENT_TYPE_FIELD 55
#define UNFURL_CGEVENT_ZOOM 28

// 缩放视口边缘保留的余量，避免光标正好贴在边缘被裁掉。
#define UNFURL_ZOOM_VIEWPORT_MARGIN 8.0

static CGEventSourceRef unfurlInputSource(void) {
	CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
	if (source != NULL) {
		CGEventSourceSetLocalEventsSuppressionInterval(source, 0.0);
	}
	return source;
}

// macOS 的辅助功能缩放只会跟着真实指针设备移动视口，合成的鼠标事件
// 不会触发边缘跟随。下面通过 SkyLight 的私有缩放接口在发送鼠标事件前
// 主动平移视口；接口在运行时解析，未来系统移除时只失去跟随能力。
typedef int UnfurlCGSConnectionID;
typedef UnfurlCGSConnectionID (*UnfurlSLSMainConnectionIDFn)(void);
typedef CGError (*UnfurlSLSGetZoomParametersForDisplayFn)(
	UnfurlCGSConnectionID, CGDirectDisplayID, CGPoint *, double *, bool *);
typedef CGError (*UnfurlSLSSetZoomParametersForDisplayFn)(
	UnfurlCGSConnectionID, CGDirectDisplayID, CGPoint *, int, int, double, double);

static UnfurlCGSConnectionID unfurlZoomConnection = 0;
static UnfurlSLSGetZoomParametersForDisplayFn unfurlGetZoomParametersForDisplay = NULL;
static UnfurlSLSSetZoomParametersForDisplayFn unfurlSetZoomParametersForDisplay = NULL;

typedef unsigned int (*UnfurlGetDblTimeFn)(void);

static UnfurlGetDblTimeFn unfurlGetDblTime = NULL;

// 读取系统双击间隔（tick，1/60 秒）。Carbon 已弃用，运行时解析，
// 解析不到时退回系统默认的 0.5 秒。
static void unfurlLoadCarbonSPI(void) {
	void *carbon = dlopen(
		"/System/Library/Frameworks/Carbon.framework/Carbon", RTLD_LAZY);
	if (carbon == NULL) {
		return;
	}
	unfurlGetDblTime = (UnfurlGetDblTimeFn)dlsym(carbon, "GetDblTime");
}

static double unfurlInputDoubleClickIntervalSeconds(void) {
	static pthread_once_t once = PTHREAD_ONCE_INIT;
	pthread_once(&once, unfurlLoadCarbonSPI);
	if (unfurlGetDblTime == NULL) {
		return 0.5;
	}
	unsigned int ticks = unfurlGetDblTime();
	if (ticks == 0) {
		return 0.5;
	}
	return (double)ticks / 60.0;
}

static void unfurlLoadZoomSPI(void) {
	void *skyLight = dlopen(
		"/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY);
	if (skyLight == NULL) {
		return;
	}
	UnfurlSLSMainConnectionIDFn mainConnectionID =
		(UnfurlSLSMainConnectionIDFn)dlsym(skyLight, "SLSMainConnectionID");
	UnfurlSLSGetZoomParametersForDisplayFn getZoom =
		(UnfurlSLSGetZoomParametersForDisplayFn)dlsym(
			skyLight, "SLSGetZoomParametersForDisplay");
	UnfurlSLSSetZoomParametersForDisplayFn setZoom =
		(UnfurlSLSSetZoomParametersForDisplayFn)dlsym(
			skyLight, "SLSSetZoomParametersForDisplay");
	if (mainConnectionID == NULL || getZoom == NULL || setZoom == NULL) {
		return;
	}
	unfurlZoomConnection = mainConnectionID();
	unfurlGetZoomParametersForDisplay = getZoom;
	unfurlSetZoomParametersForDisplay = setZoom;
}

// 目标点超出放大视口时，按能露出目标点的最小距离平移视口。
// 必须在发送鼠标位置之前调用，因为平移视口会带着光标一起移动。
static void unfurlEnsureZoomViewportContainsPoint(CGPoint target) {
	static pthread_once_t once = PTHREAD_ONCE_INIT;
	pthread_once(&once, unfurlLoadZoomSPI);
	if (unfurlGetZoomParametersForDisplay == NULL ||
		unfurlSetZoomParametersForDisplay == NULL || !UAZoomEnabled()) {
		return;
	}

	CGDirectDisplayID display = kCGNullDirectDisplay;
	uint32_t matched = 0;
	if (CGGetDisplaysWithPoint(target, 1, &display, &matched) != kCGErrorSuccess ||
		matched == 0) {
		return;
	}

	CGPoint origin = CGPointZero;
	double factor = 0.0;
	bool smoothing = false;
	if (unfurlGetZoomParametersForDisplay(unfurlZoomConnection, display, &origin,
			&factor, &smoothing) != kCGErrorSuccess || factor <= 1.0) {
		return;
	}

	CGRect bounds = CGDisplayBounds(display);
	CGFloat halfWidth = bounds.size.width / (2.0 * factor);
	CGFloat halfHeight = bounds.size.height / (2.0 * factor);
	CGFloat marginX = fmin(UNFURL_ZOOM_VIEWPORT_MARGIN, halfWidth / 2.0);
	CGFloat marginY = fmin(UNFURL_ZOOM_VIEWPORT_MARGIN, halfHeight / 2.0);
	CGFloat insetWidth = halfWidth - marginX;
	CGFloat insetHeight = halfHeight - marginY;

	CGPoint wanted = origin;
	if (target.x < origin.x - insetWidth) {
		wanted.x = target.x + insetWidth;
	} else if (target.x > origin.x + insetWidth) {
		wanted.x = target.x - insetWidth;
	}
	if (target.y < origin.y - insetHeight) {
		wanted.y = target.y + insetHeight;
	} else if (target.y > origin.y + insetHeight) {
		wanted.y = target.y - insetHeight;
	}

	wanted.x = fmax(CGRectGetMinX(bounds) + halfWidth,
		fmin(CGRectGetMaxX(bounds) - halfWidth, wanted.x));
	wanted.y = fmax(CGRectGetMinY(bounds) + halfHeight,
		fmin(CGRectGetMaxY(bounds) - halfHeight, wanted.y));
	if (CGPointEqualToPoint(wanted, origin)) {
		return;
	}

	unfurlSetZoomParametersForDisplay(unfurlZoomConnection, display, &wanted,
		smoothing ? 1 : 0, 0, factor, 0.0);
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
	// 辅助功能缩放开启时，window server 会重写从 HID tap 进入的鼠标位置；
	// 从 session tap 投递可绕过这层变换，否则光标会落在错误位置并来回跑。
	// 视口也不会自动跟着合成事件移动，所以先把目标点带进可见区域。
	unfurlEnsureZoomViewportContainsPoint(CGPointMake(x, y));
	CGEventPost(kCGSessionEventTap, event);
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

static int unfurlInputPostZoom(int dy) {
	CGEventSourceRef source = unfurlInputSource();
	CGEventRef event = CGEventCreateScrollWheelEvent(source,
		kCGScrollEventUnitPixel, 1, (int32_t)dy);
	if (event == NULL) {
		if (source != NULL) {
			CFRelease(source);
		}
		return -1;
	}
	// 系统辅助功能里的“使用滚动手势和修饰键缩放”，当前要求 Control。
	CGEventSetFlags(event, kCGEventFlagMaskControl);
	// 把滚轮事件标成缩放事件，否则系统只会把它当普通滚动。
	CGEventSetIntegerValueField(event, (CGEventField)UNFURL_CGEVENT_TYPE_FIELD,
		UNFURL_CGEVENT_ZOOM);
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
	backspaceKeyCode = 51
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

// 点击按下到抬起的保持时间。合成点击如果瞬间完成，Wails 在标题栏启动的
// 原生窗口移动来不及开始，AppKit 会报 "Window move completed without beginning"。
const clickHold = 50 * time.Millisecond

// System 是 macOS 上的真实输入实现。
type System struct {
	mu        sync.Mutex
	pressed   map[string]heldButton
	nextEvent int64
	clicks    clickCounter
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

func (s *System) Zoom(dy int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if C.unfurlInputPostZoom(C.int(dy)) != 0 {
		return errors.New("无法发送缩放事件")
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
	clickState := s.clicks.next(button, x, y, time.Now(), doubleClickInterval())
	s.nextEvent++
	if err := postButton(code, buttonPhaseDown, x, y, s.nextEvent, clickState); err != nil {
		return err
	}
	time.Sleep(clickHold)
	return postButton(code, buttonPhaseUp, x, y, s.nextEvent, clickState)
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
	s.clicks.reset(button)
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
	var keyCode int
	switch key {
	case "enter":
		keyCode = enterKeyCode
	case "backspace":
		keyCode = backspaceKeyCode
	default:
		return fmt.Errorf("不支持的键 %q", key)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if C.unfurlInputPostKeyCode(C.int(keyCode)) != 0 {
		return fmt.Errorf("无法发送按键 %q", key)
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

func doubleClickInterval() time.Duration {
	return time.Duration(float64(C.unfurlInputDoubleClickIntervalSeconds()) * float64(time.Second))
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
