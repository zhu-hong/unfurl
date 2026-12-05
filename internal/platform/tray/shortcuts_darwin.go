//go:build darwin && cgo

package tray

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Cocoa

#include <stdlib.h>
#import <Cocoa/Cocoa.h>

static void sendResponderAction(const char *selectorName) {
	NSString *name = [NSString stringWithUTF8String:selectorName];
	[NSApp sendAction:NSSelectorFromString(name) to:nil from:nil];
}
*/
import "C"

import (
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// registerShortcuts restores the standard editing key equivalents. They
// normally live on the Edit menu, but an Accessory app has no menu bar, so the
// window's key-binding layer is the only place left to catch them. The actions
// are forwarded through the responder chain exactly like the native menu items
// would be, which keeps copy and paste working in the webview.
func registerShortcuts(window *application.WebviewWindow) {
	shortcuts := []struct {
		accelerator string
		action      string
	}{
		{"Cmd+X", "cut:"},
		{"Cmd+C", "copy:"},
		{"Cmd+V", "paste:"},
		{"Cmd+A", "selectAll:"},
		{"Cmd+Z", "undo:"},
		{"Cmd+Shift+Z", "redo:"},
	}
	for _, shortcut := range shortcuts {
		action := shortcut.action
		window.RegisterKeyBinding(shortcut.accelerator, func(application.Window) {
			sendResponderAction(action)
		})
	}

	// The close button hides the window and its inspector; keep the keyboard
	// path consistent.
	window.RegisterKeyBinding("Cmd+W", func(application.Window) {
		hideWindow(window)
	})
}

// sendResponderAction runs on a goroutine started by the key-binding layer,
// so the AppKit call has to hop back to the main thread first.
func sendResponderAction(action string) {
	application.InvokeSync(func() {
		cAction := C.CString(action)
		defer C.free(unsafe.Pointer(cAction))
		C.sendResponderAction(cAction)
	})
}
