import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The look: Linear's. A dense, quiet interface, near-black in the dark and warm grey in the light, one deep teal accent, hairline
/// dividers instead of boxes, 13 pt text, and small round status icons.
enum Theme {
    /// Deep teal (#0F766E), and a lighter one (#2DD4BF) on the dark canvas.
    static let accent = Color(light: .init(srgbRed: 0.059, green: 0.463, blue: 0.431, alpha: 1), dark: .init(srgbRed: 0.176, green: 0.831, blue: 0.749, alpha: 1))
    /// Text and marks drawn on the accent: white on the deep teal, near-black on the light teal.
    static let onAccent = Color(light: .init(white: 1, alpha: 1), dark: .init(srgbRed: 0.04, green: 0.12, blue: 0.11, alpha: 1))

    static let canvas = Color(light: .init(white: 1.0, alpha: 1), dark: .init(srgbRed: 0.090, green: 0.094, blue: 0.106, alpha: 1))
    static let sidebar = Color(light: .init(srgbRed: 0.957, green: 0.957, blue: 0.965, alpha: 1), dark: .init(srgbRed: 0.063, green: 0.067, blue: 0.075, alpha: 1))
    static let raised = Color(light: .init(srgbRed: 0.972, green: 0.972, blue: 0.980, alpha: 1), dark: .init(srgbRed: 0.118, green: 0.122, blue: 0.137, alpha: 1))
    static let hover = Color(light: .init(white: 0, alpha: 0.045), dark: .init(white: 1, alpha: 0.05))
    static let selected = Color(light: .init(white: 0, alpha: 0.075), dark: .init(white: 1, alpha: 0.09))
    static let divider = Color(light: .init(white: 0, alpha: 0.08), dark: .init(white: 1, alpha: 0.07))
    static let primary = Color(light: .init(srgbRed: 0.114, green: 0.122, blue: 0.145, alpha: 1), dark: .init(srgbRed: 0.929, green: 0.933, blue: 0.945, alpha: 1))
    static let secondary = Color(light: .init(srgbRed: 0.42, green: 0.44, blue: 0.48, alpha: 1), dark: .init(srgbRed: 0.55, green: 0.57, blue: 0.62, alpha: 1))
    static let tertiary = Color(light: .init(srgbRed: 0.62, green: 0.64, blue: 0.68, alpha: 1), dark: .init(srgbRed: 0.40, green: 0.42, blue: 0.47, alpha: 1))

    static let inProgress = Color(red: 0.949, green: 0.659, blue: 0.133)
    static let done = accent
    static let danger = Color(red: 0.89, green: 0.33, blue: 0.33)
    static let success = Color(red: 0.30, green: 0.69, blue: 0.47)

    #if os(macOS)
    static let scale: CGFloat = 1
    #else
    /// iPhone and iPad read from further away and are touched, so the type is a little larger than the Mac's dense 13 pt.
    static let scale: CGFloat = 1.15
    #endif
    static let body = Font.system(size: 13 * scale)
    static let small = Font.system(size: 12 * scale)
    static let tiny = Font.system(size: 11 * scale)
    static let title = Font.system(size: 20 * scale, weight: .semibold)
    static let heading = Font.system(size: 13 * scale, weight: .medium)
    static let mono = Font.system(size: 11 * scale, design: .monospaced)
}

/// A color as plain numbers, so the same palette builds an `NSColor` on the Mac and a `UIColor` on iPhone and iPad.
nonisolated struct Tone: Sendable {
    var red: Double, green: Double, blue: Double, alpha: Double
    init(white: Double, alpha: Double) { (red, green, blue, self.alpha) = (white, white, white, alpha) }
    init(srgbRed: Double, green: Double, blue: Double, alpha: Double) { (red, self.green, self.blue, self.alpha) = (srgbRed, green, blue, alpha) }
}

// The system resolves a dynamic color on whatever thread is drawing, never on the main actor, so everything it calls is nonisolated.
#if os(macOS)
private nonisolated func platformColor(_ tone: Tone) -> NSColor { NSColor(srgbRed: tone.red, green: tone.green, blue: tone.blue, alpha: tone.alpha) }
#else
private nonisolated func platformColor(_ tone: Tone) -> UIColor { UIColor(red: tone.red, green: tone.green, blue: tone.blue, alpha: tone.alpha) }
#endif

extension Color {
    /// A color that follows the system appearance.
    init(light: Tone, dark: Tone) {
        #if os(macOS)
        self.init(nsColor: NSColor(name: nil) { @Sendable appearance in
            appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? platformColor(dark) : platformColor(light)
        })
        #else
        self.init(uiColor: UIColor { @Sendable traits in traits.userInterfaceStyle == .dark ? platformColor(dark) : platformColor(light) })
        #endif
    }

    /// "#019eff" (or without the #), as a color; nil if it is not a hex color.
    init?(hex: String?) {
        guard var text = hex?.trimmingCharacters(in: .whitespaces), !text.isEmpty else { return nil }
        if text.hasPrefix("#") { text.removeFirst() }
        guard text.count == 6, let value = Int(text, radix: 16) else { return nil }
        self.init(red: Double((value >> 16) & 255) / 255, green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
    }
}
