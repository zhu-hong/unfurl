//go:build darwin && (!production || devtools)

package devtools

// inspector_darwin.go opens the WKWebView Web Inspector on macOS 13.3+.
//
// This lives in the app (internal/platform/devtools), not in the wails source tree, because wails v3.1.0
// (after PR #6087) needs the private_mac_apis build tag for OpenDevTools(),
// and even WITH that tag, on macOS 13.3+ wails only sets `inspectable` and
// never sets the private `developerExtrasEnabled` preference that newer
// macOS versions gate the local inspector on. The working sequence is:
//
//  1. inspectable = YES                        (public, macOS 13.3+)
//  2. preferences.developerExtrasEnabled = YES (private KVC, guarded)
//  3. [_inspector show], wait for the frontend, then [_inspector detach]
//
// Setup is split in two:
//  - enable()           — sets 1+2 as early as possible (WebKit prefers these
//    before the first page load; on some macOS versions a late write may not
//    reach an already-loaded page).
//  - toggle()           — the ⌥⌘I toggle: show or hide.
//
// Detach policy: the inspector is detached exactly ONCE (on its first open)
// so the first appearance is guaranteed to be visible as a window. After
// that, WebKit restores whatever position the user chose in the inspector UI,
// so closing and reopening no longer forces it out of a dock.
//
// The file is excluded from production builds unless the `devtools` build tag
// is present, so private selectors never ship in a plain production binary.
// Every private selector is looked up at runtime and guarded; if Apple
// removes one, the operations silently do nothing.

/*
#cgo CFLAGS: -mmacosx-version-min=10.13 -x objective-c
#cgo LDFLAGS: -framework Cocoa -framework WebKit

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

// Whether the inspector has been detached at least once in this process.
static BOOL inspectorDetachedOnce = NO;

// The app's own WKWebView, pinned once found so we never target the Web
// Inspector's internal webview. Re-found if its window is gone (e.g. the
// window was destroyed and recreated).
static WKWebView *appWebView = nil;

// The _inspector instance is cached because WebKit hands out different
// objects on each _inspector call, and the fresh ones report isVisible=NO
// even while the inspector is on screen — which broke the toggle and
// stacked multiple inspector windows. The cached instance reports the
// state correctly.
static id cachedInspector = nil;

static WKWebView *findAppWebView(void);

static WKWebView *resolveAppWebView(void) {
	if (appWebView != NULL && appWebView.window != nil) {
		return appWebView;
	}
	WKWebView *wv = findAppWebView();
	if (wv != appWebView) {
		appWebView = wv;
		cachedInspector = nil;
	}
	return wv;
}

static WKWebView *findWKWebView(NSView *root) {
	if ([root isKindOfClass:[WKWebView class]]) {
		return (WKWebView *)root;
	}
	for (NSView *sub in root.subviews) {
		WKWebView *found = findWKWebView(sub);
		if (found) {
			return found;
		}
	}
	return NULL;
}

// Whether a window belongs to the Web Inspector UI. The inspector UI is
// rendered in a WKWebView, so when an inspector window is key we would
// otherwise find THAT webview and open an inspector for the inspector,
// stacking nested inspector windows on every click.
//
// The window title is not localized in practice ("Web Inspector — <host>"),
// but the private window class is checked too so a localized or changed title
// cannot break the skip.
static BOOL isInspectorWindow(NSWindow *window) {
	if ([window.title hasPrefix:@"Web Inspector"]) {
		return YES;
	}
	Class inspectorClass = NSClassFromString(@"_WKInspectorWindow");
	return inspectorClass != Nil && [window isKindOfClass:inspectorClass];
}

// 独立（detached）inspector 的窗口；docked 模式下没有这个窗口。
// 只认已上屏的窗口，避免把 docked 状态下残留的隐藏窗口重新显示出来。
static NSWindow *findInspectorWindow(void) {
	for (NSWindow *window in [NSApp windows]) {
		if (isInspectorWindow(window) && window.isVisible) {
			return window;
		}
	}
	return nil;
}

// 把应用窗口和独立 inspector 窗口提到最前。只 orderFront，不改 level。
// 应用窗口只在已可见时提升：延迟回调可能晚于用户关闭窗口，不能再把它
// 重新显示出来，否则会绕过 Wails 的 Hidden 状态，关窗按钮又失效。
static void raiseAppAndInspectorWindow(void) {
	NSWindow *appWindow = appWebView != nil ? appWebView.window : nil;
	if (appWindow != nil && appWindow.isVisible) {
		[appWindow orderFrontRegardless];
	}
	NSWindow *inspectorWindow = findInspectorWindow();
	if (inspectorWindow == nil) {
		return;
	}
	[inspectorWindow orderFrontRegardless];
	[inspectorWindow makeKeyWindow];
}

// 菜单项是否是 WebKit 的 Inspect Element。
static BOOL menuItemIsInspect(NSMenuItem *item) {
	if (item == nil) {
		return NO;
	}
	NSString *title = item.title;
	if ([title localizedCaseInsensitiveContainsString:@"inspect"]) {
		return YES;
	}
	return [title containsString:@"检查"] || [title containsString:@"檢查"];
}

// 右键菜单的 Inspect Element 由 WebKit 直接打开 inspector，绕过了 Toggle。
// 菜单结束后短暂检查 inspector 窗口，窗口一出现就提到最前；2 秒内没出现
// （docked 模式）就停止。
static void raiseInspectorAfterContextMenu(int attempts) {
	if (attempts >= 20) {
		return;
	}
	if (findInspectorWindow() != nil) {
		raiseAppAndInspectorWindow();
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(100 * NSEC_PER_MSEC)),
		dispatch_get_main_queue(), ^{
			raiseInspectorAfterContextMenu(attempts + 1);
		});
}

static BOOL contextMenuObserverInstalled = NO;

static void installContextMenuObserver(void) {
	if (contextMenuObserverInstalled) {
		return;
	}
	contextMenuObserverInstalled = YES;
	[[NSNotificationCenter defaultCenter]
		addObserverForName:NSMenuDidSendActionNotification
		            object:nil
		             queue:[NSOperationQueue mainQueue]
		        usingBlock:^(NSNotification *note) {
		NSMenu *menu = note.object;
		if (menu == nil) {
			return;
		}
		NSMenuItem *item = nil;
		NSNumber *index = note.userInfo[@"NSMenuItemIndex"];
		if (index != nil) {
			NSInteger i = index.integerValue;
			if (i >= 0 && i < (NSInteger)menu.numberOfItems) {
				item = [menu itemAtIndex:i];
			}
		} else {
			item = menu.highlightedItem;
		}
		if (menuItemIsInspect(item)) {
			raiseInspectorAfterContextMenu(0);
		}
	}];
}

// 托盘把应用窗口带回前台时，如果 inspector 是独立窗口，一起提到最前。
void wailsAppRaiseInspectorWindow(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		raiseAppAndInspectorWindow();
	});
}

// inspector 是否 docked 在应用窗口里。读私有的 isAttached；不可用时按
// 未附加处理，让窗口扫描决定。
static BOOL inspectorIsAttached(id inspector) {
	SEL sel = NSSelectorFromString(@"isAttached");
	if (![inspector respondsToSelector:sel]) {
		return NO;
	}
	@try {
		return [[inspector valueForKey:@"isAttached"] boolValue];
	} @catch (NSException *e) {
		return NO;
	}
}

// show 之后提升窗口。独立窗口可能晚一个 runloop 才就绪，先提一次再补一次；
// docked 模式没有独立窗口，只保留应用窗口在最前。
static void raiseInspectorAfterShow(id inspector) {
	if (inspectorIsAttached(inspector)) {
		return;
	}
	raiseAppAndInspectorWindow();
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(100 * NSEC_PER_MSEC)),
		dispatch_get_main_queue(), ^{
			raiseAppAndInspectorWindow();
		});
}

// Prefer the key window's webview so multi-window apps inspect the focused
// window; fall back to the first webview found in any window.
static WKWebView *findAppWebView(void) {
	NSWindow *key = [NSApp keyWindow];
	if (key != NULL && !isInspectorWindow(key)) {
		WKWebView *wv = findWKWebView(key.contentView);
		if (wv != NULL) {
			return wv;
		}
	}
	for (NSWindow *win in [NSApp windows]) {
		if (isInspectorWindow(win)) {
			continue;
		}
		WKWebView *wv = findWKWebView(win.contentView);
		if (wv != NULL) {
			return wv;
		}
	}
	return NULL;
}

// Steps 1+2: make the webview inspectable. Idempotent; safe to call again
// from the toggle path in case the startup call ran before the view existed.
static void ensureDevToolsEnabled(WKWebView *webView) {
	if (@available(macOS 13.3, *)) {
		webView.inspectable = YES;
	}
	WKPreferences *prefs = webView.configuration.preferences;
	if ([prefs respondsToSelector:NSSelectorFromString(@"_setDeveloperExtrasEnabled:")]) {
		@try {
			[prefs setValue:@YES forKey:@"developerExtrasEnabled"];
		} @catch (NSException *e) {
		}
	}
}

// KVC read of the private isVisible property; NO on any failure.
static BOOL inspectorIsVisible(id inspector) {
	SEL sel = NSSelectorFromString(@"isVisible");
	if (![inspector respondsToSelector:sel]) {
		return NO;
	}
	@try {
		return [[inspector valueForKey:@"isVisible"] boolValue];
	} @catch (NSException *e) {
		return NO;
	}
}

// 隐藏已经打开的 inspector。应用窗口关闭时调用，避免 inspector 窗口
// 留在一个已经隐藏的 webview 上。
static void hideInspectorIfVisible(id inspector) {
	if (inspector == nil || !inspectorIsVisible(inspector)) {
		return;
	}
	SEL hideSel = NSSelectorFromString(@"hide");
	if ([inspector respondsToSelector:hideSel]) {
		[inspector performSelector:hideSel];
	}
}

void wailsAppHideInspectorWindow(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		hideInspectorIfVisible(cachedInspector);
	});
}

// Poll isVisible (100ms interval, 5s cap) and detach once the inspector
// frontend is up. Implemented as a static recursive function so every
// dispatch_after receives a freshly-created block literal (copied to the
// heap by ARC); a self-referencing __block variable would keep a stale
// stack pointer after the original frame returns.
static void detachInspectorWhenReady(id inspector, int attempts) {
	if (attempts >= 50) {
		return;
	}
	if (inspectorIsVisible(inspector)) {
		SEL detachSel = NSSelectorFromString(@"detach");
		if ([inspector respondsToSelector:detachSel]) {
			[inspector performSelector:detachSel];
			inspectorDetachedOnce = YES;
			// detach 之后 inspector 才变成独立窗口，稍后再提一次。
			dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(100 * NSEC_PER_MSEC)),
				dispatch_get_main_queue(), ^{
					raiseAppAndInspectorWindow();
				});
		}
		return;
	}
	dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(100 * NSEC_PER_MSEC)),
		dispatch_get_main_queue(), ^{
			detachInspectorWhenReady(inspector, attempts + 1);
		});
}

void wailsAppEnableDevTools(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		installContextMenuObserver();
		WKWebView *webView = resolveAppWebView();
		if (webView == NULL) {
			return;
		}
		ensureDevToolsEnabled(webView);
	});
}

void wailsAppToggleWebInspector(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		WKWebView *webView = resolveAppWebView();
		if (webView == NULL) {
			return;
		}
		// Late fallback for the startup setup (idempotent).
		ensureDevToolsEnabled(webView);

		SEL inspectorSel = NSSelectorFromString(@"_inspector");
		if (![webView respondsToSelector:inspectorSel]) {
			return;
		}
		id inspector = [webView performSelector:inspectorSel];
		if (inspector == nil) {
			return;
		}
		if (cachedInspector == nil) {
			cachedInspector = inspector;
		}
		inspector = cachedInspector;

		// Toggle: hide it if it is already visible.
		if (inspectorIsVisible(inspector)) {
			hideInspectorIfVisible(inspector);
			return;
		}

		// 应用窗口先到最前。
		if (appWebView != nil && appWebView.window != nil) {
			[appWebView.window orderFrontRegardless];
		}

		SEL showSel = NSSelectorFromString(@"show");
		if ([inspector respondsToSelector:showSel]) {
			[inspector performSelector:showSel];
		}

		// 独立窗口把它也提到最前；docked 模式只保留应用窗口。
		raiseInspectorAfterShow(inspector);

		// Detach exactly once so the first open is guaranteed visible as a
		// window. Subsequent opens let WebKit restore the user's chosen
		// position (docked or detached) instead of forcing a floating window.
		if (!inspectorDetachedOnce) {
			detachInspectorWhenReady(inspector, 0);
		}
	});
}
*/
import "C"

// enable sets inspectable + developerExtrasEnabled as early as
// possible after the window is created. Call once at startup.
func enable() {
	C.wailsAppEnableDevTools()
}

// toggle shows or hides the WebKit inspector for the app's
// webview. Call it from a menu item, accelerator, or bound Go method.
func toggle() {
	C.wailsAppToggleWebInspector()
}

// Toggle shows or hides the WebKit inspector. The tray menu calls it in dev
// builds, where the hidden Dock icon also means no application menu bar and
// therefore no View menu.
func Toggle() {
	toggle()
}

// RaiseInspectorWindow 把已打开的独立 inspector 窗口和应用窗口一起提到最前。
// docked 模式没有独立窗口，只提升应用窗口。
func RaiseInspectorWindow() {
	C.wailsAppRaiseInspectorWindow()
}

// HideInspectorWindow 关闭应用窗口时一并隐藏已打开的 inspector。
func HideInspectorWindow() {
	C.wailsAppHideInspectorWindow()
}
