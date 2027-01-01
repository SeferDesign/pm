import SwiftUI
import SeferBrand
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Which app icon pm shows: the one that follows the device (the default), or the light or dark one always. Kept on this device
/// (`UserDefaults`), like the theme. The icons are the brand's (`PM/Icon.icon` follows the system; `IconLight.icon` and `IconDark.icon`
/// are the iPhone and iPad's alternates; `AppIconLight` and `AppIconDark` are the Mac's and Settings' pictures).
enum AppIconChoice: String, CaseIterable, Identifiable {
    case system, light, dark
    var id: String { rawValue }

    static let key = "appIcon"

    var title: String {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }

    /// What is stored; anything unknown (or nothing) follows the system.
    static func stored(_ raw: String?) -> AppIconChoice { raw.flatMap(AppIconChoice.init(rawValue:)) ?? .system }

    /// The alternate icon set to ask iOS for; nil is the main one, which follows the system.
    var alternateName: String? {
        switch self {
        case .system: nil
        case .light: "IconLight"
        case .dark: "IconDark"
        }
    }

    /// The image of a fixed icon in the asset catalog (the system one has none: it is not one picture).
    var assetName: String? {
        switch self {
        case .system: nil
        case .light: "AppIconLight"
        case .dark: "AppIconDark"
        }
    }

    /// Whether the icon can be changed here at all (an iPhone or iPad build with no alternate icons, or one the system refuses, cannot).
    @MainActor static var canChange: Bool {
        #if os(macOS)
        true
        #else
        UIApplication.shared.supportsAlternateIcons
        #endif
    }

    #if os(macOS)
    /// The Dock shows it while pm runs; the Mac has no alternate icons, so Finder and a Dock that holds pm while it is closed keep
    /// the main one, which follows the system. System takes the image away, which puts that one back.
    @MainActor func apply() {
        // A test build keeps its own icon, whatever was chosen (it shares that setting with the real app).
        guard Bundle.main.object(forInfoDictionaryKey: "CFBundleIconName") as? String != "IconTest" else { return }
        guard let name = assetName, let picture = NSImage(named: name) else {
            NSApp?.applicationIconImage = nil
            return
        }
        // A Dock icon sits inside a transparent margin (824 pt of 1024), like the ones the system draws, with a soft shadow beneath.
        let side: CGFloat = 1024, icon: CGFloat = 824
        let image = NSImage(size: NSSize(width: side, height: side), flipped: false) { rect in
            let shadow = NSShadow()
            shadow.shadowColor = NSColor(Theme.shadow).withAlphaComponent(0.3)
            shadow.shadowBlurRadius = 24
            shadow.shadowOffset = NSSize(width: 0, height: -10)
            NSGraphicsContext.saveGraphicsState()
            shadow.set()
            picture.draw(in: rect.insetBy(dx: (side - icon) / 2, dy: (side - icon) / 2))
            NSGraphicsContext.restoreGraphicsState()
            return true
        }
        NSApp?.applicationIconImage = image
    }

    @MainActor static func applyStored() { stored(UserDefaults.standard.string(forKey: key)).apply() }
    #else
    /// iOS asks the person once ("You have changed the icon") and keeps the choice itself.
    @MainActor func apply() async {
        guard UIApplication.shared.supportsAlternateIcons, UIApplication.shared.alternateIconName != alternateName else { return }
        try? await UIApplication.shared.setAlternateIconName(alternateName)
    }
    #endif
}
