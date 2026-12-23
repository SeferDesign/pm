import Foundation
import UserNotifications
#if os(macOS)
import AppKit
#endif

/// The count of Needs Me on pm's icon (SDC-317): off, or badged, and on the Mac with or without the number. Kept on this device
/// (`UserDefaults`), like the theme; badged with the number until chosen. iOS can only badge an icon with a number, so the choice
/// of leaving it out is the Mac's alone. While pm is closed the server pushes the number to an iPhone or iPad that registered for it.
nonisolated enum AppBadge {
    static let key = "appBadge"
    static let numberKey = "appBadgeNumber"

    static func isOn(_ defaults: UserDefaults = .standard) -> Bool { defaults.object(forKey: key) as? Bool ?? true }
    static func showsNumber(_ defaults: UserDefaults = .standard) -> Bool { defaults.object(forKey: numberKey) as? Bool ?? true }

    /// What the Mac's Dock icon says: the number, a dot without it, or nothing.
    static func dockLabel(count: Int, on: Bool, number: Bool) -> String? {
        guard on, count > 0 else { return nil }
        return number ? String(count) : "•"
    }

    /// The number on an iPhone's or iPad's icon; 0 takes the badge off.
    static func iconCount(count: Int, on: Bool) -> Int { on ? max(count, 0) : 0 }

    /// Puts `count` on the icon, as chosen. Does nothing under test, which has no icon of its own to mark.
    @MainActor static func apply(count: Int) {
        guard !AppEnvironment.isUnitTest else { return }
        #if os(macOS)
        NSApp?.dockTile.badgeLabel = dockLabel(count: count, on: isOn(), number: showsNumber())
        #else
        // Refused until the person allows notifications (`PushRegistration` asks), which is not an error to show.
        UNUserNotificationCenter.current().setBadgeCount(iconCount(count: count, on: isOn()), withCompletionHandler: nil)
        #endif
    }
}
