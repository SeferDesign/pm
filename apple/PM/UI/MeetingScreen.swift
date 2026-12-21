import SwiftUI
import SeferUI
import SeferBrand

/// New Meeting, the same page as the web app's: choose a client and (optionally) one of its projects, and pm starts a note for
/// the meeting, tied to them, with room for an agenda, the notes and action items, and opens it. On the Mac the meeting can also be
/// recorded instead (Call Transcription): a folder with your own Notes.md beside a live Transcript.md.
struct MeetingScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    @State private var clients: [Client] = []
    @State private var projects: [Project] = []
    @State private var client = ""
    @State private var project = 0
    @State private var title = ""
    @State private var date = Date()
    @State private var attendees = ""
    /// The guests of the event the page was opened from: a name left as it was keeps its address.
    @State private var guests: [EventGuest] = []
    /// Why the client was filled in, and which client that was.
    @State private var suggestion: (client: String, reason: String)?
    @State private var saving = false
    @State private var error: String?

    private var options: [Project] { projects.filter { $0.clientSlug == client && $0.status != "done" } }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("New Meeting")
            Hairline()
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
                    TextField("Attendees (optional)", text: $attendees, prompt: Text("Dana Lee, Sam Roe"))
                } footer: {
                    #if os(macOS)
                    Text("Start a note for the meeting, tied to the client or project, with room for an agenda, notes and action items. Or record it: the call is transcribed on this Mac into a Transcript beside your own Notes, starting now (the date is for the note).")
                    #else
                    Text("pm starts a note for the meeting, tied to the client or project, and opens it.")
                    #endif
                    if let suggestion, suggestion.client == client {
                        Label("Filled in from your calendar: \(suggestion.reason). Change it if that is wrong.", icon: "sparkles").font(Theme.small)
                    }
                }
                Section {
                    if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                    HStack(spacing: 8) {
                        Button(saving ? "Starting…" : "Start meeting note") { Task { await start() } }
                            .buttonStyle(.prominent).disabled(saving || client.isEmpty)
                            .keyboardShortcut(.defaultAction)
                        #if os(macOS)
                        Button { record() } label: { Label("Record meeting", icon: "mic") }
                            .buttonStyle(.quiet)
                            .disabled(client.isEmpty || CallTranscription.shared.recorder.isRecording)
                            .help(CallTranscription.shared.isReady ? "Record the call and transcribe it into a note beside your own" : "Set up recording in Settings → Call Transcription first")
                        #endif
                    }
                }
            }
            .pageForm()
        }
        .task {
            // Opened from a calendar event: its title, day and guests are in at once, the client once the clients are read.
            let prefill = router.meetingPrefill
            router.meetingPrefill = nil
            if let prefill {
                title = prefill.title
                date = Day.date(prefill.day) ?? date
                guests = prefill.guests
                attendees = MeetingAttendees.text(prefill.guests)
            }
            async let loadedClients = try? session.get("/clients") as [Client]
            async let loadedProjects = try? session.get("/projects") as [Project]
            clients = await loadedClients ?? []
            projects = await loadedProjects ?? []
            if let slug = prefill?.client, clients.contains(where: { $0.slug == slug }) {
                client = slug
                if let id = prefill?.project, projects.contains(where: { $0.id == id && $0.clientSlug == slug }) { project = id }
                suggestion = prefill?.reason.map { (slug, $0) }
            }
        }
        // A different client's project no longer applies; one of the new client's does.
        .onChange(of: client) { if !options.contains(where: { $0.id == project }) { project = 0 } }
    }

    #if os(macOS)
    /// Opens the Record sheet for this client (or project) and title; it starts when you confirm there.
    private func record() {
        let name = title.trimmingCharacters(in: .whitespaces)
        var request = CTRecordRequest()
        if !name.isEmpty { request.title = name }
        if project != 0 { request.project = project } else { request.client = client }
        request.attendees = MeetingAttendees.names(MeetingAttendees.parse(attendees, known: guests))
        CallTranscription.shared.recordRequest = request
    }
    #endif

    private func start() async {
        saving = true
        error = nil
        defer { saving = false }
        let name = title.trimmingCharacters(in: .whitespaces)
        let people = MeetingAttendees.parse(attendees, known: guests)
        do {
            let note: PMNote = try await session.client().send("POST", "/workflows/meeting", body: NewMeetingBody(
                client: client, project: project == 0 ? nil : project, title: name.isEmpty ? nil : name, date: Day.string(date),
                attendees: people.isEmpty ? nil : people))
            session.didChangeData()
            title = ""
            attendees = ""
            router.open(.note(note.id))
        } catch {
            self.error = error.localizedDescription
        }
    }
}
