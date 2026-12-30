import SwiftUI
import SeferUI
import SeferBrand

/// The description as Markdown. Where pm can change it at the source it has an Edit (pencil) button: nothing is editable until it
/// is pressed, and Save writes the text back.
struct TaskDescription: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    @State private var handle = MarkdownEditorHandle()
    @State private var editing = false
    @State private var saving = false
    @State private var text = ""
    @State private var selection = ""
    @State private var previewing = false
    /// The text with a checkbox just ticked, shown at once while it is saved.
    @State private var ticked: String?
    @Environment(\.brandCalm) private var calm
    @State private var hovering = false

    /// The calm task keeps the pencil out of sight until the pointer is on the text (always there on a touch screen).
    private var showsPencil: Bool {
        #if os(macOS)
        !calm || hovering
        #else
        true
        #endif
    }

    /// Links by `@`, only where the text stays in pm: a source would get a link others cannot open.
    @State private var completions = Autocomplete.pmLinks()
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
                    Button("Cancel") { editing = false }.keyboardShortcut(.cancelAction).buttonStyle(.cancel).disabled(saving).help("Cancel (Esc)")
                    Button { save() } label: { Label("Save", icon: "check") }.keyboardShortcut(.return, modifiers: .command).buttonStyle(.prominent).disabled(saving || text == source).help("Save (⌘↩)")
                }
                Group {
                    if previewing {
                        MarkdownPreview(source: text).padding(12)
                    } else {
                        MarkdownTextEditor(text: $text, selection: $selection, handle: handle, autocomplete: task.source == "pm" ? completions : nil, onSubmit: save)
                            .onAppear { Task { handle.focus() } }
                    }
                }
                .frame(minHeight: 200)
                    .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
                    .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
            } else if source.isEmpty {
                Button { edit() } label: { Text("Add description").font(Theme.body).foregroundStyle(Theme.tertiary).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }
                    .buttonStyle(.plain)
            } else {
                HStack(alignment: .top, spacing: 6) {
                    MarkdownView(source: source, onToggle: toggle).frame(maxWidth: .infinity, alignment: .leading)
                    if task.canEditBody {
                        Button { edit() } label: { Lucide("pencil").frame(width: 26, height: 22).contentShape(Rectangle()) }
                            .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                            .accessibilityLabel("Edit the description")
                            .help("Edit the description")
                            .opacity(showsPencil ? 1 : 0)
                    }
                }
                .onHover { hovering = $0 }
            }
        }
        .onChange(of: task.id) { editing = false; ticked = nil }
        .onChange(of: editing) { router.editingText = editing }
        .onDisappear { router.editingText = false }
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
        guard !saving, text != source else { return }
        saving = true
        Task {
            let updated = await session.update(task, body: .some(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : text))
            saving = false
            if updated != nil { editing = false }
        }
    }
}
