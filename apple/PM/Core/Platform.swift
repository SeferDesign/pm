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

extension Platform {
    /// The iPhone Duo: a phone whose screen is nearly as wide as it is tall (every other iPhone is under 0.5, the Duo is about 0.69).
    /// iOS lays its tab bar out down the side there, with room for a separate round button after it, which is where New task goes;
    /// on every other iPhone a sixth tab would push the tab bar into iOS's own More tab, so New task stays a toolbar item.
    @MainActor
    static var isDuo: Bool {
        #if os(macOS)
        false
        #else
        let size = UIScreen.main.bounds.size
        return UIDevice.current.userInterfaceIdiom == .phone && min(size.width, size.height) / max(size.width, size.height) > 0.6
        #endif
    }
}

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
