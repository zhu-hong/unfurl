//go:build darwin && cgo

package input

// 显示器睡眠状态的读取和远程唤醒方式参考 macpad（MIT），
// 许可声明见 internal/usecase/trackpad/MACPAD_LICENSE.md。

/*
#cgo LDFLAGS: -framework ApplicationServices -framework IOKit

#include <ApplicationServices/ApplicationServices.h>
#include <IOKit/pwr_mgt/IOPMLib.h>
#include <stdint.h>

// 读取在线显示器和其中处于睡眠状态的数量。
static int unfurlReadDisplaySleepState(int *online, int *asleep) {
	CGDirectDisplayID ids[32];
	uint32_t count = 0;
	CGError result = CGGetOnlineDisplayList(32, ids, &count);
	if (result != kCGErrorSuccess) {
		return (int)result;
	}
	int sleeping = 0;
	for (uint32_t i = 0; i < count; i++) {
		if (CGDisplayIsAsleep(ids[i])) {
			sleeping++;
		}
	}
	*online = (int)count;
	*asleep = sleeping;
	return 0;
}

static IOPMAssertionID unfurlUserActivityAssertionID = 0;

// 声明远程用户活动，让显示器重新通电并重新开始正常的睡眠计时；
// 它不会解锁屏幕。
static int unfurlDeclareUserActivity(void) {
	IOPMAssertionID id = unfurlUserActivityAssertionID;
	IOReturn result = IOPMAssertionDeclareUserActivity(
		CFSTR("Unfurl trackpad remote input"), kIOPMUserActiveRemote, &id);
	if (result == kIOReturnSuccess) {
		unfurlUserActivityAssertionID = id;
	}
	return (int)result;
}
*/
import "C"

import "fmt"

// AllDisplaysAsleep 判断所有在线显示器是否都处于睡眠状态。
func (*System) AllDisplaysAsleep() (bool, error) {
	var online, asleep C.int
	if result := C.unfurlReadDisplaySleepState(&online, &asleep); result != 0 {
		return false, fmt.Errorf("CGGetOnlineDisplayList returned CGError %d", int(result))
	}
	return allOnlineDisplaysAsleep(int(online), int(asleep)), nil
}

// DeclareUserActivity 让系统把远程输入当成用户活动并唤醒显示器。
func (*System) DeclareUserActivity() error {
	if result := C.unfurlDeclareUserActivity(); result != 0 {
		return fmt.Errorf("IOPMAssertionDeclareUserActivity returned 0x%x", uint32(result))
	}
	return nil
}
