import SwiftUI

/// Editing a client: its name, the color that marks its tasks and projects across pm, the weekdays its work is planned on and its retainer. The rest of a client (notes, ties to Linear
/// and ClickUp, instructions) is edited on the web.
struct ClientFormView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    /// nil adds a new client.
    var client: Client?
    var onSaved: (Client) -> Void = { _ in }

    @State private var draft: ClientDraft
    @State private var saving = false
    @State private var error: String?

    init(client: Client? = nil, onSaved: @escaping (Client) -> Void = { _ in }) {
        self.client = client
        self.onSaved = onSaved
        _draft = State(initialValue: client.map(ClientDraft.init) ?? ClientDraft())
    }

    private var creating: Bool { client == nil }

    var body: some View {
        #if os(macOS)
        VStack(spacing: 0) {
            form
            Divider().overlay(Theme.divider)
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                Button(saving ? "Saving…" : creating ? "Add client" : "Save") { Task { await save() } }
                    .keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(saving || !draft.isValid())
            }
            .padding(12)
        }
        .frame(width: 460, height: 640)
        #else
        NavigationStack {
            form
                .navigationTitle(creating ? "Add client" : "Edit client").navigationBarTitleDisplayMode(.inline)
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
                LabeledContent("Status") {
                    RichMenuPicker(selection: $draft.status, options: ClientDraft.statuses.map { .init($0, $0.capitalized, mark: .color($0 == "active" ? Theme.success : $0 == "paused" ? .orange : Theme.tertiary)) })
                }
                LabeledContent("Color") { ColorField(hex: $draft.color) }
            } footer: {
                Text("The Clients page lists active clients unless you pick another status. A done client, with its projects and tasks, is hidden everywhere else. The color marks the client's tasks and projects across pm.")
            }
            Section {
                FlowLayout(spacing: 6) {
                    ForEach(ClientDraft.weekdays, id: \.day) { weekday in
                        let on = draft.rhythm[weekday.day] != nil
                        Button { if on { draft.rhythm[weekday.day] = nil } else { draft.rhythm[weekday.day] = "" } } label: {
                            Text(weekday.short).font(Theme.small).frame(minWidth: 34)
                                .padding(.horizontal, 6).padding(.vertical, 5)
                                .foregroundStyle(on ? Color.white : Theme.secondary)
                                .background(RoundedRectangle(cornerRadius: 6).fill(on ? Theme.accent : Theme.raised))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(weekday.name).accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    }
                }
                ForEach(ClientDraft.weekdays.filter { draft.rhythm[$0.day] != nil }, id: \.day) { weekday in
                    LabeledContent(weekday.name) {
                        RichMenuPicker(selection: Binding(get: { draft.rhythm[weekday.day] ?? "" }, set: { draft.rhythm[weekday.day] = $0 }), options: [
                            .init("", "All day", mark: .symbol("sun")), .init("morning", "Mornings", mark: .symbol("sunrise")), .init("afternoon", "Afternoons", mark: .symbol("moon"))
                        ])
                    }
                }
            } header: {
                Text("Planned on")
            } footer: {
                Text("The weekdays (and, if you like, only the mornings or afternoons) this client's work is planned on. The day and week planners suggest those days and group its tasks there, but use other days when those are full, and for anything late, due before the next such day, or planned for another day. None chosen: any day.")
            }
            Section {
                LabeledContent("Hours") {
                    // The title is only the field's name for VoiceOver: shown, it sits beside the hours as a label ("None 20").
                    TextField("Hours", text: $draft.retainerHours, prompt: Text("None")).labelsHidden().multilineTextAlignment(.trailing).frame(maxWidth: 120)
                        #if !os(macOS)
                        .keyboardType(.decimalPad)
                        #endif
                }
                LabeledContent("Each") {
                    RichMenuPicker(selection: $draft.retainerPeriod, options: [
                        .init("weekly", "Week", mark: .symbol("calendar-days")), .init("monthly", "Month", mark: .symbol("calendar")), .init("quarterly", "Quarter", mark: .symbol("calendar-clock"))
                    ])
                }
            } header: {
                Text("Retainer")
            } footer: {
                Text("The hours this client pays for each period. With the client tied to Biz, its page shows the time logged there and not yet on an invoice against them. Leave the hours empty for none.")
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
            let saved: Client
            if let client {
                saved = try await session.client().send("PATCH", "/clients/\(APIClient.segment(client.slug))", body: draft.body())
            } else {
                saved = try await session.client().send("POST", "/clients", body: draft.body())
            }
            session.didChangeData()
            dismiss()
            if creating { onSaved(saved) }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
