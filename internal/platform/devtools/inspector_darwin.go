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
//  3. [_inspector show] / [_inspector hide]
//
// Setup is split in two:
//  - Enable()           — sets 1+2 as early as possible (WebKit prefers these
//    before the first page load; on some macOS versions a late write may not
//    reach an already-loaded page).
//  - Toggle()           — the ⌥⌘I toggle: show or hide.
//
// The inspector keeps WebKit's default docked presentation; this file only
// opens and closes it.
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

// 隐藏已经打开的 inspector。Toggle 用它收起 inspector。
static void hideInspectorIfVisible(id inspector) {
	if (inspector == nil || !inspectorIsVisible(inspector)) {
		return;
	}
	SEL hideSel = NSSelectorFromString(@"hide");
	if ([inspector respondsToSelector:hideSel]) {
		[inspector performSelector:hideSel];
	}
}

void wailsAppEnableDevTools(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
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

		SEL showSel = NSSelectorFromString(@"show");
		if ([inspector respondsToSelector:showSel]) {
			[inspector performSelector:showSel];
		}
	});
}
*/
import "C"

// Enable sets inspectable + developerExtrasEnabled as early as
// possible after the window is created. Call once at startup.
func Enable() {
	C.wailsAppEnableDevTools()
}

// Toggle shows or hides the WebKit inspector. The View menu calls it in dev
// builds.
func Toggle() {
	C.wailsAppToggleWebInspector()
}
