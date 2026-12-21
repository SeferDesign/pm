import SwiftUI
import SeferUI
import SeferBrand

extension PMTask {
    /// pm can change the title at its source for every source it reads from but Bitbucket.
    var canEditTitle: Bool { ["github", "clickup", "linear", "jira", "pm"].contains(source) }
}

/// Edit title…, from a task's More menu: the title in a field, and Save, which changes it at the source. Save is only on for a
/// title that is different and not empty, and the sheet closes when the source took the change.
struct EditTitleView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var draft = ""
    @State private var saving = false
    @FocusState private var focused: Bool

    private func close() { session.titleTask = nil }
    private var next: String { draft.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    private var changed: Bool { !next.isEmpty && next != task.title }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Edit title").font(Theme.heading)
            Text("\(task.externalId ?? task.sourceName) is renamed at its source too.").font(Theme.small).foregroundStyle(Theme.secondary)
            TextField("Title", text: $draft, axis: .vertical)
                .lineLimit(1...6).focused($focused).disabled(saving)
                .textFieldStyle(.roundedBorder)
                .onSubmit { save() }
            HStack {
                Spacer()
                Button("Cancel") { close() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel).disabled(saving)
                Button { save() } label: { Label("Save", icon: "check") }.buttonStyle(.prominent).disabled(!changed || saving)
            }
        }
        .padding(18)
        .frame(minWidth: 340, idealWidth: 420)
        .presentationDetents([.medium])
        .onAppear { draft = task.title; focused = true }
    }

    private func save() {
        guard changed, !saving else { return }
        saving = true
        let title = next
        Task {
            let updated = await session.update(task, title: title)
            saving = false
            if updated != nil { close() }
        }
    }
}
