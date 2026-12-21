import SwiftUI
import SeferBrand

/// A small option of a form: a hairline chip that is lit in the accent color when it is on. With no title it is an icon alone.
struct OptionChip: View {
    var title: String?
    var icon: String
    var on: Bool
    var label: String?
    var action: () -> Void
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            OptionChipLabel(title: title, icon: icon, on: on, hovering: hovering)
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel(label ?? title ?? "")
        .accessibilityValue(on ? "On" : "Off")
        .accessibilityAddTraits(.isToggle)
    }
}

/// How an option chip looks, for a chip that opens a menu instead of switching on and off.
struct OptionChipLabel: View {
    var title: String?
    var icon: String
    var on: Bool
    var hovering = false

    var body: some View {
        HStack(spacing: 6) {
            Lucide(icon, size: 13).foregroundStyle(on ? Theme.accent : Theme.secondary)
            if let title { Text(title).lineLimit(1) }
        }
        .font(Theme.body).foregroundStyle(Theme.primary)
        .padding(.horizontal, 8).frame(minHeight: 24)
        .background(hovering ? Theme.selected : on ? Theme.accent.opacity(0.12) : Theme.hover, in: RoundedRectangle(cornerRadius: 6))
        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(on ? Theme.accent.opacity(0.45) : Theme.divider, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 6))
    }
}

/// The eye that switches a Markdown field between writing and its preview, the same everywhere one is written (a task's description, a
/// note, the tasks AI proposed). It is lit while the preview is showing. Where it sits is up to the screen: beside the form's other
/// options, or at the top of a note.
struct PreviewEye: View {
    @Binding var on: Bool
    /// What is previewed: "the description", "the note".
    var what = "the description"

    var body: some View {
        OptionChip(title: nil, icon: "eye", on: on, label: "Preview \(what)") { on.toggle() }
            .help(on ? "Back to writing" : "Preview \(what)")
    }
}

/// A due date as a chip that opens a day picker, with Today and "No Due Date" in it. It reads "No Due Date" until a day is chosen.
struct DueDateChip: View {
    @Binding var hasDue: Bool
    @Binding var due: Date
    /// GitHub issues have no due date.
    var allowed = true
    /// What the chip says until a day is chosen.
    var placeholder = "No Due Date"
    /// Just the calendar while no day is chosen (New task), the day beside it once one is.
    var iconOnlyWhenEmpty = false
    @State private var open = false

    static func dayLabel(_ date: Date) -> String { date.formatted(.dateTime.month(.abbreviated).day()) }

    var body: some View {
        OptionChip(title: hasDue && allowed ? Self.dayLabel(due) : iconOnlyWhenEmpty ? nil : placeholder, icon: "calendar", on: hasDue && allowed, label: hasDue && allowed ? nil : placeholder) { open = true }
            .disabled(!allowed)
            .help(allowed ? "Set a due date" : "GitHub issues have no due date.")
            .picking(isPresented: $open) {
                picker
                #if !os(macOS)
                    .presentationDetents([.height(440)]).presentationDragIndicator(.visible)
                #endif
            }
    }

    /// The app's own month, as the plan's: choosing a day sets it and closes the list.
    var picker: some View {
        let day = Binding(get: { Day.string(due) }, set: { chosen in
            due = Day.date(chosen) ?? due
            hasDue = true
            open = false
        })
        return VStack(alignment: .leading, spacing: 8) {
            MiniCalendar(selected: day)
            Hairline()
            HStack {
                Button("Today") { hasDue = true; due = Day.date(Day.today()) ?? Date(); open = false }.buttonStyle(.quiet)
                Spacer()
                if hasDue { Button("No Due Date") { hasDue = false; open = false }.buttonStyle(.quiet) }
            }
        }
        #if os(macOS)
        .padding(12).frame(width: 280)
        #else
        .padding(16)
        #endif
    }
}
