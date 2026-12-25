import Foundation
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The few things that differ between the Mac and an iPhone or iPad.
nonisolated enum Platform {
    /// How this device describes itself to the server, so Connected apps on the web can tell them apart.
    @MainActor
    static var deviceName: String {
        #if os(macOS)
        Host.current().localizedName ?? "this Mac"
        #else
        UIDevice.current.name
        #endif
    }
}

extension Platform {
    /// Whether the app has room for a task beside the list: the Mac and the iPad, not the iPhone (where a task is a sheet).
    @MainActor
    static var hasTaskPane: Bool {
        #if os(macOS)
        true
        #else
        UIDevice.current.userInterfaceIdiom != .phone
        #endif
    }
}

#if !os(macOS)
extension Platform {
    /// Puts the keyboard away, whichever field has it (a SwiftUI field or the description's text view).
    @MainActor
    static func hideKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}
#endif

nonisolated enum Pasteboard {
    @MainActor
    static func copy(_ text: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }
}

#if !os(macOS)
/// The Mac brings its main window forward from the launcher; on iPhone and iPad the app is the one window.
@MainActor
enum MainWindow {
    static func show() {}
}
#endif

extension Platform {
    /// Opens a web address (a call's link) in the default browser or app.
    @MainActor
    static func open(_ url: URL) {
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }
}

extension Platform {
    /// Whether the app is in front.
    @MainActor static var isActive: Bool {
        #if os(macOS)
        NSApplication.shared.isActive
        #else
        UIApplication.shared.applicationState == .active
        #endif
    }
}
