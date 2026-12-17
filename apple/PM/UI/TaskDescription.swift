import SwiftUI

/// The description as Markdown. Where pm can change it at the source it has an Edit (pencil) button: nothing is editable until it
/// is pressed, and Save writes the text back.
struct TaskDescription: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var editing = false
    @State private var saving = false
    @State private var text = ""
    @State private var selection = ""
    @State private var previewing = false
    /// The text with a checkbox just ticked, shown at once while it is saved.
    @State private var ticked: String?

    private var source: String { ticked ?? task.body ?? "" }
    /// Boxes can be ticked where the description can be changed.
    private var toggle: ((Int) -> Void)? {
        guard task.canEditBody else { return nil }
        return { line in tick(line) }
    }

    private func edit() { text = source; selection = ""; previewing = false; editing = true }

    /// No heading: the text follows the title, as in Linear. Edit is a pencil at its end; with nothing written there is a line to add it.
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if editing {
                HStack {
                    PreviewEye(on: $previewing)
                    Spacer()
                    Button("Cancel") { editing = false }.buttonStyle(.quiet).disabled(saving)
                    Button { save() } label: { Label("Save", icon: "check") }.buttonStyle(.prominent).disabled(saving || text == source)
                }
                Group {
                    if previewing {
                        ScrollView { if text.isBlank { Text("Nothing written yet.").font(Theme.small).foregroundStyle(Theme.secondary) } else { MarkdownView(source: text) } }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                    } else {
                        MarkdownTextEditor(text: $text, selection: $selection)
                    }
                }
                .frame(minHeight: 200)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
            } else if source.isEmpty {
                Button { edit() } label: { Label("Add a description", icon: "pencil") }
                    .buttonStyle(.quiet)
                    .help("Write the description")
            } else {
                HStack(alignment: .top, spacing: 6) {
                    MarkdownView(source: source, onToggle: toggle).frame(maxWidth: .infinity, alignment: .leading)
                    if task.canEditBody {
                        Button { edit() } label: { Lucide("pencil").frame(width: 26, height: 22).contentShape(Rectangle()) }
                            .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                            .accessibilityLabel("Edit the description")
                            .help("Edit the description")
                    }
                }
            }
        }
        .onChange(of: task.id) { editing = false; ticked = nil }
        .onChange(of: task.body) { ticked = nil }
    }

    /// Ticking a box saves the description as if it had been edited by hand.
    private func tick(_ line: Int) {
        guard !saving else { return }
        let next = MarkdownChecklist.toggled(source, line: line)
        guard next != source else { return }
        ticked = next
        saving = true
        Task {
            let updated = await session.update(task, body: .some(next))
            saving = false
            if updated == nil { ticked = nil }
        }
    }

    private func save() {
        saving = true
        Task {
            let updated = await session.update(task, body: .some(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : text))
            saving = false
            if updated != nil { editing = false }
        }
    }
}
