import SwiftUI

/// Editing a client: its name and the color that marks its tasks and projects across pm. The rest of a client (notes, ties to Linear
/// and ClickUp, instructions) is edited on the web or with `pm client edit`.
struct ClientFormView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var client: Client

    @State private var draft: ClientDraft
    @State private var saving = false
    @State private var error: String?

    init(client: Client) {
        self.client = client
        _draft = State(initialValue: ClientDraft(client))
    }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Divider().overlay(Theme.divider)
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(saving || !draft.isValid())
            }
            .padding(12)
        }
        .frame(width: 460, height: 340)
        #else
        NavigationStack {
            form
                .navigationTitle("Edit client").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button(saving ? "Saving…" : "Save") { Task { await save() } }.disabled(saving || !draft.isValid()) }
                }
        }
        #endif
    }

    private var form: some View {
        Form {
            Section {
                TextField("Name", text: $draft.name)
                LabeledContent("Color") { ColorField(hex: $draft.color) }
            } footer: {
                Text("The color marks the client's tasks and projects across pm.")
            }
            #if !os(macOS)
            if let error { Section { Text(error).font(Theme.small).foregroundStyle(Theme.danger) } }
            #endif
        }
        .formStyle(.grouped)
    }

    private func save() async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            let _: Client = try await session.client().send("PATCH", "/clients/\(APIClient.segment(client.slug))", body: draft.body())
            session.didChangeData()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
