import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The look: Linear's, set in SF Pro. A quiet interface on cool neutral grey and white, one deep teal accent, 14 pt text, one 40 pt line
/// per task, hairline dividers, capsule labels and a quiet strip for each group.
enum Theme {
    /// Deep teal (#0F766E), and a lighter one (#3CCFBA) on the dark canvas.
    static let accent = Color(light: .init(srgbRed: 0.059, green: 0.463, blue: 0.431, alpha: 1), dark: .init(srgbRed: 0.235, green: 0.812, blue: 0.729, alpha: 1))
    /// A wash of the accent: the open task's row, the block you are in.
    static let accentSoft = Color(light: .init(srgbRed: 0.882, green: 0.941, blue: 0.933, alpha: 1), dark: .init(srgbRed: 0.078, green: 0.192, blue: 0.180, alpha: 1))
    /// Text and marks drawn on the accent: white on the deep teal, near-black on the light teal.
    static let onAccent = Color(light: .init(white: 1, alpha: 1), dark: .init(srgbRed: 0.024, green: 0.125, blue: 0.110, alpha: 1))

    static let canvas = Color(light: .init(white: 1.0, alpha: 1), dark: .init(srgbRed: 0.078, green: 0.082, blue: 0.090, alpha: 1))
    static let sidebar = Color(light: .init(srgbRed: 0.953, green: 0.953, blue: 0.961, alpha: 1), dark: .init(srgbRed: 0.047, green: 0.051, blue: 0.055, alpha: 1))
    static let raised = Color(light: .init(srgbRed: 0.965, green: 0.965, blue: 0.973, alpha: 1), dark: .init(srgbRed: 0.110, green: 0.114, blue: 0.125, alpha: 1))
    static let hover = Color(light: .init(white: 0, alpha: 0.045), dark: .init(white: 1, alpha: 0.05))
    static let selected = Color(light: .init(white: 0, alpha: 0.075), dark: .init(white: 1, alpha: 0.09))
    /// The edge of a floating window (the launcher, New task): a little firmer than a divider, so the card stands out from whatever is behind it.
    static let windowEdge = Color(light: .init(white: 0, alpha: 0.16), dark: .init(white: 1, alpha: 0.18))
    static let divider = Color(light: .init(white: 0, alpha: 0.08), dark: .init(white: 1, alpha: 0.07))
    static let primary = Color(light: .init(srgbRed: 0.106, green: 0.110, blue: 0.122, alpha: 1), dark: .init(srgbRed: 0.929, green: 0.933, blue: 0.941, alpha: 1))
    static let secondary = Color(light: .init(srgbRed: 0.384, green: 0.392, blue: 0.424, alpha: 1), dark: .init(srgbRed: 0.639, green: 0.647, blue: 0.678, alpha: 1))
    static let tertiary = Color(light: .init(srgbRed: 0.604, green: 0.612, blue: 0.643, alpha: 1), dark: .init(srgbRed: 0.420, green: 0.427, blue: 0.459, alpha: 1))

    /// In progress is amber ("first light"); the red below is only for what needs you or is late.
    static let inProgress = Color(light: .init(srgbRed: 0.851, green: 0.557, blue: 0.122, alpha: 1), dark: .init(srgbRed: 0.941, green: 0.682, blue: 0.259, alpha: 1))
    static let done = accent
    static let danger = Color(light: .init(srgbRed: 0.831, green: 0.325, blue: 0.231, alpha: 1), dark: .init(srgbRed: 0.941, green: 0.467, blue: 0.376, alpha: 1))
    static let success = Color(red: 0.30, green: 0.69, blue: 0.47)

    #if os(macOS)
    static let scale: CGFloat = 1
    #else
    /// iPhone and iPad read from further away and are touched, so the type is a little larger than the Mac's.
    static let scale: CGFloat = 1.1
    #endif
    static let body = Font.system(size: 14 * scale)
    /// A task's title in a list: a touch heavier than the text around it.
    static let rowTitle = Font.system(size: 14 * scale, weight: .medium)
    static let small = Font.system(size: 12.5 * scale)
    static let tiny = Font.system(size: 11.5 * scale)
    static let title = Font.system(size: 28 * scale, weight: .semibold)
    static let heading = Font.system(size: 14 * scale, weight: .medium)
    static let mono = Font.system(size: 12 * scale, design: .monospaced)
    /// One task, one line, and what a row of a list, the sidebar or a group's header stands at least as tall as: the Mac's pointer is exact, but a finger
    /// needs 44 pt.
    #if os(macOS)
    static let rowHeight: CGFloat = 40
    static let touchHeight: CGFloat = 30
    static let headerHeight: CGFloat = 36
    #else
    static let rowHeight: CGFloat = 44
    static let touchHeight: CGFloat = 44
    static let headerHeight: CGFloat = 44
    #endif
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
