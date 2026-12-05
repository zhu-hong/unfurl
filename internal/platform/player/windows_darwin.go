//go:build darwin && cgo

package player

/*
#cgo LDFLAGS: -framework CoreGraphics -framework CoreFoundation
#include <CoreGraphics/CoreGraphics.h>
#include <CoreFoundation/CoreFoundation.h>

// countIINAWindows 统计 IINA 的普通窗口（layer 0、可见）数量。
// 最小化或隐藏的窗口仍在 All 列表里，不会被当成关闭。
static int countIINAWindows(void) {
	CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionAll, kCGNullWindowID);
	if (windows == NULL) {
		return -1;
	}

	int count = 0;
	CFIndex total = CFArrayGetCount(windows);
	for (CFIndex i = 0; i < total; i++) {
		CFDictionaryRef info = (CFDictionaryRef)CFArrayGetValueAtIndex(windows, i);
		if (info == NULL) {
			continue;
		}
		CFStringRef owner = (CFStringRef)CFDictionaryGetValue(info, kCGWindowOwnerName);
		if (owner == NULL || CFGetTypeID(owner) != CFStringGetTypeID()) {
			continue;
		}
		if (CFStringCompare(owner, CFSTR("IINA"), 0) != kCFCompareEqualTo) {
			continue;
		}

		CFNumberRef layerNumber = (CFNumberRef)CFDictionaryGetValue(info, kCGWindowLayer);
		int layer = 0;
		if (layerNumber != NULL) {
			CFNumberGetValue(layerNumber, kCFNumberIntType, &layer);
		}
		if (layer != 0) {
			continue;
		}

		CFNumberRef alphaNumber = (CFNumberRef)CFDictionaryGetValue(info, kCGWindowAlpha);
		double alpha = 1.0;
		if (alphaNumber != NULL) {
			CFNumberGetValue(alphaNumber, kCFNumberDoubleType, &alpha);
		}
		if (alpha <= 0.0) {
			continue;
		}
		count++;
	}

	CFRelease(windows);
	return count;
}
*/
import "C"

func iinaWindowCount() int {
	return int(C.countIINAWindows())
}
