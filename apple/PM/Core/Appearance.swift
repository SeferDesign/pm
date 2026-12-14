import SwiftUI
#if os(macOS)
import AppKit
#endif

/// Whether pm is drawn light, dark, or as the system is (the default). Kept on this device (`UserDefaults`), like the web app's, which is the browser's.
enum AppearanceMode: String, CaseIterable, Identifiable {
    case light, dark, system
    var id: String { rawValue }

    static let key = "appearance"

    var title: String {
        switch self {
        case .light: "Light"
        case .dark: "Dark"
        case .system: "System"
        }
    }

    /// Nil follows the system.
    var colorScheme: ColorScheme? {
        switch self {
        case .light: .light
        case .dark: .dark
        case .system: nil
        }
    }

    /// What is stored; anything unknown (or nothing) is the system's.
    static func stored(_ raw: String?) -> AppearanceMode { raw.flatMap(AppearanceMode.init(rawValue:)) ?? .system }

    #if os(macOS)
    /// The whole app, not only its windows: the launcher and the other panels follow too.
    @MainActor func apply() {
        NSApp?.appearance = switch self {
        case .light: NSAppearance(named: .aqua)
        case .dark: NSAppearance(named: .darkAqua)
        case .system: nil
        }
    }

    @MainActor static func applyStored() { stored(UserDefaults.standard.string(forKey: key)).apply() }
    #endif
}

/// Whether Today's combined view fills in the stretches of the day with nothing in them. On unless it is turned off; kept on this device, like the theme.
enum FreeTime {
    static let key = "showFreeTime"
}

/// Draws a view in the chosen appearance, and keeps it in step when the choice changes.
private struct AppliesAppearance: ViewModifier {
    @AppStorage(AppearanceMode.key) private var raw = AppearanceMode.system.rawValue

    func body(content: Content) -> some View {
        let mode = AppearanceMode.stored(raw)
        content
            .preferredColorScheme(mode.colorScheme)
            #if os(macOS)
            .onChange(of: raw, initial: true) { mode.apply() }
            #endif
    }
}

extension View {
    /// The chosen appearance (Settings → Appearance), for a window's root view.
    func appliesAppearance() -> some View { modifier(AppliesAppearance()) }
}
