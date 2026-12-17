import SwiftUI

extension PMTask {
    /// pm can change the title at its source for every source it reads from but Bitbucket.
    var canEditTitle: Bool { ["github", "clickup", "linear", "jira"].contains(source) }
}

/// A task's title. Where pm can change it at the source it is a field: click it and type, and leaving it (or Return) saves a changed
/// title; the same or an empty one is not sent, and Escape puts the old one back.
struct TaskTitle: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var draft = ""
    @State private var saving = false
    @FocusState private var focused: Bool

    var body: some View {
        if task.canEditTitle {
            TextField("Title", text: $draft, axis: .vertical)
                .textFieldStyle(.plain).font(Theme.title).foregroundStyle(Theme.primary).lineLimit(1...8)
                .focused($focused)
                .padding(.horizontal, 6).padding(.vertical, 2)
                .background(focused ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: 6))
                .padding(.horizontal, -6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onAppear { draft = task.title }
                .onChange(of: task.title) { draft = task.title }
                .onChange(of: focused) { if !focused { commit() } }
                .onSubmit { focused = false }
                .onKeyPress(.escape) {
                    guard focused else { return .ignored }
                    draft = task.title
                    focused = false
                    return .handled
                }
                .help("Click to rename")
                .accessibilityLabel("Title")
        } else {
            Text(task.title).font(Theme.title).foregroundStyle(Theme.primary).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func commit() {
        let next = draft.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard !saving else { return }
        guard !next.isEmpty, next != task.title else { draft = task.title; return }
        draft = next
        saving = true
        Task {
            let updated = await session.update(task, title: next)
            saving = false
            draft = updated?.title ?? task.title
        }
    }
}
