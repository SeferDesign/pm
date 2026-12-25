import SwiftUI
import SeferUI
import SeferBrand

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
    /// ⌘ and this opens it.
    var shortcut: KeyEquivalent?
    @State private var open = false

    static func dayLabel(_ date: Date) -> String { date.formatted(.dateTime.month(.abbreviated).day()) }

    var body: some View {
        OptionChip(title: hasDue && allowed ? Self.dayLabel(due) : iconOnlyWhenEmpty ? nil : placeholder, icon: "calendar", on: hasDue && allowed, label: hasDue && allowed ? nil : placeholder) { open = true }
            .disabled(!allowed)
            .help(allowed ? "Set a due date" + (shortcut.map { " ⌘\($0.character)" } ?? "") : "GitHub issues have no due date.")
            .background {
                if let shortcut {
                    Button("") { open = true }.keyboardShortcut(shortcut, modifiers: .command)
                        .disabled(!allowed).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
                }
            }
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
