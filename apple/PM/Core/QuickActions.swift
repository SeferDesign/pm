import Foundation

/// The actions on the iPhone's and iPad's Home Screen icon (touch and hold, or 3D Touch on older phones). They are declared in
/// `Info.plist` (`UIApplicationShortcutItems`), so they are there from the first install; each one is an address the app already
/// opens (`seferpm://new-task`, `seferpm://today`, `seferpm://plan/day`), so the router needs nothing new.
nonisolated enum QuickAction: String, CaseIterable {
    case newTask = "new-task"
    case today
    case planDay = "plan-day"

    /// The link the router opens for it.
    var url: URL {
        switch self {
        case .newTask: URL(string: "\(AppLink.scheme)://new-task")!
        case .today: URL(string: "\(AppLink.scheme)://today")!
        case .planDay: URL(string: "\(AppLink.scheme)://plan/day")!
        }
    }

    /// The action a shortcut item's type names, or nil for one this version does not know.
    init?(type: String) {
        self.init(rawValue: type)
    }
}

#if !os(macOS)
import UIKit

extension QuickAction {
    /// Runs a Home Screen action, returning whether it was one of ours.
    @MainActor @discardableResult
    static func perform(_ item: UIApplicationShortcutItem, router: AppRouter = Shared.router) -> Bool {
        guard let action = QuickAction(type: item.type) else { return false }
        router.handle(action.url)
        return true
    }
}

/// The scene's delegate, which hears about a Home Screen action chosen while pm is already running (a cold launch is handled where
/// the scene connects, in `PMPhoneDelegate`).
final class PMSceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(QuickAction.perform(shortcutItem))
    }
}
#endif
