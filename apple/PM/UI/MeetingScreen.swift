import SwiftUI

/// The Meeting workflow, the same page as the web app's: choose a client and (optionally) one of its projects, and pm starts a note for
/// the meeting, tied to them, with room for an agenda, the notes and action items, and opens it.
struct MeetingScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    @State private var clients: [Client] = []
    @State private var projects: [Project] = []
    @State private var client = ""
    @State private var project = 0
    @State private var title = ""
    @State private var date = Date()
    @State private var saving = false
    @State private var error: String?

    private var options: [Project] { projects.filter { $0.clientSlug == client && $0.status != "done" } }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Meeting")
            Divider().overlay(Theme.divider)
            Form {
                Section {
                    LabeledContent("Client") {
                        RichMenuPicker(selection: $client, options: clients.map { .init($0.slug, $0.name, mark: .color(Color(hex: $0.color))) }, placeholder: "Choose a client…")
                    }
                    LabeledContent("Project") {
                        RichMenuPicker(selection: $project,
                                       options: [.init(0, "The client in general", mark: .color(Color(hex: clients.first { $0.slug == client }?.color)))]
                                           + options.map { .init($0.id, $0.name, mark: .color(Color(hex: $0.clientColor))) })
                            .disabled(client.isEmpty)
                    }
                    DatePicker("Date", selection: $date, displayedComponents: .date)
                    TextField("Title (optional)", text: $title, prompt: Text("Meeting \(Day.string(date))"))
                } footer: {
                    Text("pm starts a note for the meeting, tied to the client or project, and opens it.")
                }
                Section {
                    if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                    Button(saving ? "Starting…" : "Start meeting note") { Task { await start() } }
                        .buttonStyle(.prominent).disabled(saving || client.isEmpty)
                        .keyboardShortcut(.defaultAction)
                }
            }
            .formStyle(.grouped)
        }
        .task {
            async let loadedClients = try? session.get("/clients") as [Client]
            async let loadedProjects = try? session.get("/projects") as [Project]
            clients = await loadedClients ?? []
            projects = await loadedProjects ?? []
        }
        .onChange(of: client) { project = 0 }
    }

    private func start() async {
        saving = true
        error = nil
        defer { saving = false }
        let name = title.trimmingCharacters(in: .whitespaces)
        do {
            let note: PMNote = try await session.client().send("POST", "/workflows/meeting", body: NewMeetingBody(
                client: client, project: project == 0 ? nil : project, title: name.isEmpty ? nil : name, date: Day.string(date)))
            session.didChangeData()
            title = ""
            router.open(.note(note.id))
        } catch {
            self.error = error.localizedDescription
        }
    }
}
