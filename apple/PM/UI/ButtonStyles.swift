import SwiftUI
import SeferUI

// The pointer's fill and the app's button styles (hover, quiet, tinted), apart from the rows and chips in Components.swift.

/// The Mac's pointer lighting a control up: a faint fill behind it while the pointer is over it (a press fills it a little more).
/// `inset` grows the fill past the control, for a bare icon, without moving anything. The iPhone has no pointer, so nothing shows.
struct HoverFill: ViewModifier {
    var radius: CGFloat = 6
    var inset: CGFloat = 0
    var pressed = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.isFocused) private var focused
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .background {
                RoundedRectangle(cornerRadius: radius).fill(pressed ? Theme.selected : (hovering || focused) && enabled ? Theme.hover : .clear).padding(-inset)
            }
            .animation(.easeOut(duration: 0.12), value: hovering)
            .onHover { hovering = $0 }
    }
}

extension View {
    func hoverFill(radius: CGFloat = 6, inset: CGFloat = 0, pressed: Bool = false) -> some View {
        modifier(HoverFill(radius: radius, inset: inset, pressed: pressed))
    }
}

/// A button with no look of its own that lights up under the pointer: the plain style for icon buttons and rows, which the plain
/// style leaves looking dead on the Mac.
struct HoverButtonStyle: ButtonStyle {
    var inset: CGFloat = 0

    func makeBody(configuration: Configuration) -> some View {
        // A bare icon gives under the press; a row (no inset) does not shrink, it only fills.
        configuration.label.hoverFill(inset: inset, pressed: configuration.isPressed).pressFeel(configuration.isPressed && inset > 0, amount: 0.88)
    }
}

extension ButtonStyle where Self == HoverButtonStyle {
    /// For a row or a labelled button.
    static var hover: HoverButtonStyle { HoverButtonStyle() }
    /// For a bare icon, whose fill reaches 4 pt past it.
    static var hoverIcon: HoverButtonStyle { HoverButtonStyle(inset: 4) }
}

/// The Cancel button of a form or a dialog: plain grey text with no box, lit softly under the pointer, so it does not compete with the action
/// beside it. Everywhere there is a Cancel button it is this (the web's is the ghost button); Esc does the same.
struct CancelButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Lit(configuration: configuration)
    }

    private struct Lit: View {
        var configuration: ButtonStyleConfiguration
        @Environment(\.isEnabled) private var enabled
        @Environment(\.isFocused) private var focused
        @State private var hovering = false

        var body: some View {
            let lit = (hovering || focused) && enabled
            configuration.label
                .labelStyle(.titleAndIcon)
                .font(Theme.small.weight(.medium))
                .lineLimit(1).fixedSize()
                .foregroundStyle(lit ? Theme.primary : Theme.secondary)
                .padding(.horizontal, 10)
                .frame(height: 26)
                .background(configuration.isPressed || lit ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .opacity(!enabled ? 0.4 : 1)
                .pressFeel(configuration.isPressed)
                .animation(.easeOut(duration: 0.12), value: lit)
                .onHover { hovering = $0 }
        }
    }
}

extension ButtonStyle where Self == CancelButtonStyle {
    static var cancel: CancelButtonStyle { CancelButtonStyle() }
}

/// An outlined button in a color (a task's "Mark done" is green), so the main way to finish something stands apart from the quiet ones.
/// It fills in while pressed, and a little under the pointer.
struct TintedButtonStyle: ButtonStyle {
    var tint: Color

    func makeBody(configuration: Configuration) -> some View {
        Lit(configuration: configuration, tint: tint)
    }

    private struct Lit: View {
        var configuration: ButtonStyleConfiguration
        var tint: Color
        @Environment(\.isEnabled) private var enabled
        @Environment(\.isFocused) private var focused
        @State private var hovering = false

        var body: some View {
            configuration.label
                // A Label in a list or form row on iOS is drawn as its icon alone, which left buttons blank: always show both.
                .labelStyle(.titleAndIcon)
                .font(Theme.small.weight(.medium))
                .lineLimit(1).fixedSize()
                .foregroundStyle(tint)
                .padding(.horizontal, 10)
                .frame(height: 26)
                .background(tint.opacity(configuration.isPressed ? 0.24 : (hovering || focused) && enabled ? 0.12 : 0), in: RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(tint.opacity(0.45), lineWidth: 1))
                .opacity(enabled ? 1 : 0.4)
                .pressFeel(configuration.isPressed)
                .animation(.easeOut(duration: 0.12), value: hovering)
                .onHover { hovering = $0 }
        }
    }
}

extension ButtonStyle where Self == TintedButtonStyle {
    static func tinted(_ tint: Color) -> TintedButtonStyle { TintedButtonStyle(tint: tint) }
}
