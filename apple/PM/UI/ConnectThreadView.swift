import SwiftUI
import SeferUI
import SeferBrand

/// Connects an agent thread that already exists in T3 Code to a task: paste its id or its link. pm then follows it as one it started
/// (what it is doing, its pull request, its screenshots, a notification when it needs you).
struct ConnectThreadView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var task: PMTask
    @State private var thread = ""
    @State private var busy = false
    @FocusState private var focused: Bool

    private var ready: Bool { !thread.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !busy }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Add an existing thread").font(Theme.heading)
            Text("Connect an agent thread you already have in T3 Code to this task. pm follows it as if it had started it: what it is doing, its pull request and its screenshots, and a notification when it needs you.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            VStack(alignment: .leading, spacing: 4) {
                Text("Thread id or link").font(Theme.small).foregroundStyle(Theme.secondary)
                TextField("Thread id or link", text: $thread, prompt: Text(verbatim: "A thread id, or https://app.t3.codes/threads/…"))
                    .textFieldStyle(.roundedBorder)
                    .focused($focused)
                    .autocorrectionDisabled()
                    #if !os(macOS)
                    .textInputAutocapitalization(.never)
                    .keyboardType(.URL)
                    #endif
                    .onSubmit { connect() }
                Text("Copy it from T3 Code, or with `t3 thread list` on your Mac.").font(Theme.small).foregroundStyle(Theme.tertiary)
            }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button { connect() } label: { Label(busy ? "Connecting…" : "Connect", icon: "link-2") }
                    .buttonStyle(.prominent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!ready)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 460)
        .presentationDetents([.medium])
        .task { focused = true }
    }

    private func connect() {
        guard ready else { return }
        busy = true
        let value = thread.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            // A failure says why in the banner and keeps the sheet open, so the id can be corrected.
            if await session.connectThread(taskId: task.id, thread: value) { dismiss() } else { busy = false }
        }
    }
}
