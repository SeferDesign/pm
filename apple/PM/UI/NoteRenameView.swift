import SDCPower
import SwiftUI
import SeferUI
import SeferBrand

/// A note's file name: starts from the title (the text's first heading), so a note begun as "Untitled" and then headed "Call with Dana" is
/// renamed to match in one step. `rename` answers whether it worked.
struct NoteRenameView: View {
    var note: PMNote
    var rename: (String) async -> Bool
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var busy = false

    private var ready: Bool { !busy && !name.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Hairline()
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel)
                Button(busy ? "Renaming…" : "Rename") { Task { await submit() } }.keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!ready)
            }
            .padding(12)
        }
        .frame(width: 420)
        #else
        NavigationStack {
            form
                .navigationTitle("Rename note").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button(busy ? "Renaming…" : "Rename") { Task { await submit() } }.disabled(!ready) }
                }
        }
        #endif
    }

    private var form: some View {
        Form {
            TextField("File name", text: $name)
            Text("Changes the file name in ~/.pm/notes. Now: \(note.path)")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .formStyle(.grouped)
        .onAppear { name = note.title }
    }

    private func submit() async {
        busy = true
        if await rename(name.trimmingCharacters(in: .whitespaces)) { dismiss() }
        busy = false
    }
}

extension NoteEditorScreen {
    /// Checklist items that are to become tasks.
    struct ItemTasks: Identifiable {
        let id = UUID()
        var lines: [NoteChecklist.TaskLine]
    }

    struct SuggestedTasks: Identifiable {
        let id = UUID()
        var tasks: [NoteSuggestion.Suggested]
        var projectId: Int?
    }
}
