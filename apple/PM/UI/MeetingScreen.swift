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
    #if os(macOS)
    @AppStorage("meetingRecord") private var recording = false
    #endif
    /// The client the last note was started for, which the next starts on.
    @AppStorage("meetingClient") private var lastClient = ""
    /// Today's and tomorrow's meetings, to start a note from.
    @State private var meetings: [EventEntry] = []
    /// People from the chosen client's past meetings.
    @State private var past: [PastAttendee] = []
    @FocusState private var typingPeople: Bool

    private var options: [Project] { projects.filter { $0.clientSlug == client && $0.status != "done" } }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle("New Meeting")
            HeaderRule()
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
                    LabeledContent("Date") { DatePicker("Date", selection: $date, displayedComponents: .date).labelsHidden().fixedSize() }
                    LabeledContent("Title") { TextField("Title", text: $title, prompt: Text("Optional")).labelsHidden().textFieldStyle(.plain) }
                    LabeledContent("Attendees") { TextField("Attendees", text: $attendees, prompt: Text("Optional")).labelsHidden().textFieldStyle(.plain).focused($typingPeople) }
                    let suggested = typingPeople ? MeetingAttendees.suggestions(for: attendees, from: past) : []
                    if !suggested.isEmpty {
                        FlowLayout(spacing: 6) {
                            ForEach(suggested, id: \.self) { person in
                                Button(person.label, icon: "user-plus") { add(person) }.buttonStyle(.quiet).help(person.email ?? person.label)
                            }
                        }
                    }
                    #if os(macOS)
                    Toggle("Record", isOn: $recording)
                        .disabled(CallTranscription.shared.recorder.isRecording)
                        .help(CallTranscription.shared.isReady ? "Record the call and transcribe it beside your notes" : "Set up recording in Settings → Call Transcription first")
                    #endif
                } footer: {
                    if let suggestion, suggestion.client == client {
                        Label("From your calendar: \(suggestion.reason)", icon: "wand").font(Theme.small)
                    }
                }
                Section {
                    if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
                    Button(saving ? "Starting…" : "Start note") { submit() }
                        .buttonStyle(.prominent).disabled(saving || client.isEmpty)
                        .keyboardShortcut(.defaultAction)
                }
                if !meetings.isEmpty {
                    Section {
                        ForEach(meetings) { entry in
                            Button { fill(MeetingPrefill(event: entry.event, day: entry.day)) } label: {
                                HStack(spacing: 8) {
                                    Lucide("calendar", size: 13).foregroundStyle(Theme.secondary)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(entry.event.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                                        Text("\(Day.relative(entry.day)) \(entry.event.startLocal.suffix(5))").font(Theme.small).foregroundStyle(Theme.secondary)
                                    }
                                    Spacer(minLength: 0)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .pageForm()
        }
        .environment(\.brandHeaderWidth, BrandLayout.formWidth)
        .task {
            // Opened from a calendar event: its title, day and guests are in at once, the client once the clients are read.
            let prefill = router.meetingPrefill
            router.meetingPrefill = nil
            if let prefill { fill(prefill) }
            async let loadedClients = try? session.get("/clients") as [Client]
            async let loadedProjects = try? session.get("/projects") as [Project]
            clients = await loadedClients ?? []
            projects = await loadedProjects ?? []
            if let prefill {
                choose(prefill)
            } else if client.isEmpty, clients.contains(where: { $0.slug == start }) {
                client = start
            }
        }
        .task {
            let today = Day.today()
            let found = (try? await session.get("/calendar/events", query: ["from": today, "to": Day.adding(1, to: today)]) as CalendarEvents)?.events ?? []
            meetings = found.filter { !$0.allDay }.sorted { $0.startLocal < $1.startLocal }.map { EventEntry(event: $0, day: String($0.startLocal.prefix(10))) }
        }
        .task(id: client) {
            guard !client.isEmpty else { past = []; return }
            past = (try? await session.get("/calendar/attendees", query: ["client": client]) as PastAttendees)?.attendees ?? []
        }
        // A different client's project no longer applies; one of the new client's does.
        .onChange(of: client) { if !options.contains(where: { $0.id == project }) { project = 0 } }
    }

    /// The client you came from, else the one last used.
    private var start: String {
        for destination in router.path.reversed() {
            if case .client(let slug) = destination { return slug }
            if case .project(let ref) = destination { return String(ref.prefix { $0 != "/" }) }
        }
        return lastClient
    }

    private func fill(_ prefill: MeetingPrefill) {
        title = prefill.title
        date = Day.date(prefill.day) ?? date
        guests = prefill.guests
        attendees = MeetingAttendees.text(prefill.guests)
        if !clients.isEmpty { choose(prefill) }
    }

    /// The event's client and project, when it was matched to one.
    private func choose(_ prefill: MeetingPrefill) {
        guard let slug = prefill.client, clients.contains(where: { $0.slug == slug }) else { return }
        client = slug
        if let id = prefill.project, projects.contains(where: { $0.id == id && $0.clientSlug == slug }) { project = id }
        suggestion = prefill.reason.map { (slug, $0) }
    }

    private func add(_ person: PastAttendee) {
        if let email = person.email, !guests.contains(where: { $0.email == email }) { guests.append(EventGuest(email: email, name: person.name)) }
        attendees = MeetingAttendees.adding(person, to: attendees)
    }

    private func submit() {
        #if os(macOS)
        if recording && !CallTranscription.shared.recorder.isRecording {
            record()
            return
        }
        #endif
        Task { await start() }
    }

    #if os(macOS)
    /// Opens the Record sheet for this client (or project) and title; it starts when you confirm there.
    private func record() {
        let name = title.trimmingCharacters(in: .whitespaces)
        var request = CTRecordRequest()
        if !name.isEmpty { request.title = name }
        if project != 0 { request.project = project } else { request.client = client }
        request.attendees = MeetingAttendees.names(MeetingAttendees.parse(attendees, known: guests))
        lastClient = client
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
            lastClient = client
            title = ""
            attendees = ""
            router.open(.note(note.id))
        } catch {
            self.error = error.localizedDescription
        }
    }
}
