#if os(macOS)
import SwiftUI

/// "Record meeting" on the Notes page and on client, project and task pages (prefilled with that page). Disabled, with a pointer
/// to Settings, until Call Transcription is set up.
struct RecordMeetingButton: View {
    var task: Int? = nil
    var project: Int? = nil
    var client: String? = nil
    /// In the window's toolbar, which draws the button itself.
    var inToolbar = false
    @State private var model = CallTranscription.shared

    var body: some View {
        let button = Button {
            model.recordRequest = CTRecordRequest(task: task, project: project, client: client)
        } label: {
            Label(model.recorder.isRecording ? "Recording…" : "Record meeting", icon: "mic").labelStyle(.titleAndIcon)
        }
        .disabled(model.recorder.isRecording)
        .help(model.isReady ? "Record a call and transcribe it into a note" : "Set up recording in Settings → Call Transcription first")
        if inToolbar { button } else { button.buttonStyle(.quiet) }
    }
}

/// Before recording: the note's title and place, and the reminder to tell people.
struct RecordMeetingView: View {
    var request: CTRecordRequest
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var model = CallTranscription.shared
    @State private var title = ""
    /// The client's slug ("" for standalone), then optionally one of its projects (0 for none).
    @State private var client = ""
    @State private var project = 0
    @State private var clients: [Client] = []
    @State private var projects: [Project] = []
    @State private var error: String?

    var body: some View {
        VStack(spacing: 0) {
            Form {
                if model.isReady {
                    if let event = request.event, let link = event.url.flatMap(URL.init(string:)) {
                        LabeledContent("Meeting") { Link(event.provider.map { "Open \($0)" } ?? "Open the call", destination: link).font(Theme.small) }
                    }
                    TextField("Title", text: $title)
                    if !request.fixed {
                        NotePlacePicker(client: $client, project: $project, clients: clients, projects: projects)
                        if let reason = request.suggestionReason, request.suggestedClient != nil {
                            Label("Suggested from your calendar: \(reason). Change it if that is wrong.", icon: "sparkles")
                                .font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                    }
                    if model.showsReminder {
                        Label("Tell everyone on the call that you are recording. Recording laws vary by place, and some need everyone's consent.", icon: "info")
                            .font(Theme.small).foregroundStyle(Theme.primary)
                    }
                    Text("Your mic and the call's audio are recorded and transcribed on this Mac. The note appears when you stop and fills in when transcription finishes\(model.summarize ? ", with an AI summary above it" : "").")
                        .font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    Label("Recording needs setting up first: allow the microphone and system audio, and install the engine and models.", icon: "triangle-alert")
                        .font(Theme.small).foregroundStyle(Theme.primary)
                    SettingsLink { Text("Open Settings → Call Transcription") }
                        .simultaneousGesture(TapGesture().onEnded { UserDefaults.standard.set("callTranscription", forKey: "settings.pane"); dismiss() })
                }
            }
            .formStyle(.grouped)
            Divider().overlay(Theme.divider)
            HStack {
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                Button("Start recording") { start() }.keyboardShortcut(.defaultAction).buttonStyle(.prominent).disabled(!model.canRecord)
            }
            .padding(12)
        }
        .frame(width: 440)
        .task { await prefill() }
        // A new client: an untouched title follows it.
        .onChange(of: client) { old, new in
            // A meeting from your calendar keeps its own title.
            guard request.event == nil else { return }
            let name = { (slug: String) in clients.first { $0.slug == slug }?.name }
            if title == request.title || name(old).map({ title == "Meeting with \($0)" }) == true {
                title = name(new).map { "Meeting with \($0)" } ?? request.title
            }
        }
    }

    /// "Meeting with Example Co" from the page's client or project.
    private func prefill() async {
        title = request.title
        async let loadedClients = try? session.get("/clients") as [Client]
        async let loadedProjects = try? session.get("/projects") as [Project]
        clients = await loadedClients ?? []
        projects = await loadedProjects ?? []
        if request.event != nil {
            // The place that was suggested. Choosing a client clears the project, so that is set once the client has settled.
            if let slug = request.suggestedClient, clients.contains(where: { $0.slug == slug }) {
                client = slug
                if let id = request.suggestedProject {
                    try? await Task.sleep(for: .milliseconds(100))
                    project = id
                }
            }
            return
        }
        let clientName = request.client.flatMap { slug in clients.first { $0.slug == slug }?.name }
            ?? request.project.flatMap { id in projects.first { $0.id == id }?.clientName }
        // A title you already typed (on the Meeting workflow) is kept.
        if let clientName, request.title == CTRecordRequest.defaultTitle { title = "Meeting with \(clientName)" }
    }

    private func start() {
        var chosen = request
        chosen.title = title
        if !request.fixed {
            if project != 0 { chosen.project = project } else if !client.isEmpty { chosen.client = client }
        }
        do {
            try model.startMeeting(chosen)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// At the bottom of the sidebar while a meeting records (a red dot, the time, both levels, Pause and Stop) or is being transcribed.
struct CallRecordingPanel: View {
    @State private var model = CallTranscription.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let job = model.current, model.recorder.isRecording {
                HStack(spacing: 8) {
                    Circle().fill(model.recorder.isPaused ? Theme.tertiary : Theme.danger).frame(width: 8, height: 8)
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Text("\(model.recorder.isPaused ? "Paused" : "Recording") · \(CTClock.text(model.recorder.elapsed(at: context.date)))")
                            .font(Theme.small.weight(.medium)).monospacedDigit()
                    }
                    Spacer()
                }
                HStack(spacing: 6) {
                    Text(job.title).font(Theme.tiny).foregroundStyle(Theme.secondary).lineLimit(1)
                    Spacer()
                    if let note = model.jobs[job.id].flatMap({ $0.notesID ?? $0.noteID }) {
                        Button("Open notes") { Shared.router.open(.note(note)); MainWindow.show() }
                            .buttonStyle(.plain).font(Theme.tiny).foregroundStyle(Theme.accent)
                            .help("Your notes for this meeting, with the transcript filling in beside them")
                    }
                }
                Meter(icon: "mic", level: model.recorder.micLevel, help: "Your microphone")
                Meter(icon: "audio-lines", level: model.recorder.callLevel, help: "The call (system audio)")
                if let warning = model.recorder.warning {
                    Label(warning, icon: "triangle-alert").font(Theme.tiny).foregroundStyle(Theme.danger)
                        .fixedSize(horizontal: false, vertical: true)
                        .help("pm is still recording and is trying to put this right. The audio already recorded is safe.")
                }
                HStack(spacing: 6) {
                    Button(model.recorder.isPaused ? "Resume" : "Pause") {
                        if model.recorder.isPaused { model.resumeMeeting() } else { model.pauseMeeting() }
                    }
                    .buttonStyle(.quiet)
                    Button("Stop") { model.stopMeeting() }.buttonStyle(.prominent)
                }
            }
            ForEach(model.progress.sorted(by: { $0.key < $1.key }), id: \.key) { _, step in
                VStack(alignment: .leading, spacing: 4) {
                    Text(step.1).font(Theme.tiny).foregroundStyle(Theme.secondary)
                    ProgressView(value: step.0).controlSize(.small)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, model.recorder.isRecording || !model.progress.isEmpty ? 10 : 0)
        .background(model.recorder.isRecording ? Theme.raised : .clear)
    }

    private struct Meter: View {
        var icon: String
        var level: Float
        var help: String

        var body: some View {
            HStack(spacing: 6) {
                Lucide(icon, size: 12).foregroundStyle(Theme.secondary)
                GeometryReader { proxy in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Theme.divider)
                        Capsule().fill(Theme.accent).frame(width: proxy.size.width * CGFloat(min(1, level)))
                    }
                }
                .frame(height: 4)
                .animation(.linear(duration: 0.1), value: level)
            }
            .help(help)
        }
    }
}

nonisolated enum CTClock {
    /// "4:05", "1:02:09".
    static func text(_ seconds: Double) -> String {
        let total = Int(seconds)
        let (hours, minutes, secs) = (total / 3600, total / 60 % 60, total % 60)
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, secs) : String(format: "%d:%02d", minutes, secs)
    }
}

/// Lists Speaker 1…N with a few of their lines and a name field each; Rename replaces the label throughout the transcript.
/// "Suggest names with AI" fills in AI's guesses from how people address each other, for you to check.
struct RenameSpeakersView: View {
    var noteID: Int
    var text: String
    /// Saves the note first, so AI reads what is on screen.
    var saveFirst: () async -> Void
    var rename: (String) -> Void
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var names: [String: String] = [:]
    @State private var reasons: [String: String] = [:]
    @State private var asking = false
    @State private var error: String?

    private var speakers: [CTTranscript.Named] { CTTranscript.speakers(in: text, you: CallTranscription.shared.accountName) }
    private var unnamed: Bool { speakers.contains { $0.label.hasPrefix("Speaker ") } }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                ForEach(speakers, id: \.label) { speaker in
                    Section(speaker.label) {
                        TextField("Name", text: Binding(get: { names[speaker.label] ?? "" }, set: { names[speaker.label] = $0 }), prompt: Text(speaker.label))
                        if let reason = reasons[speaker.label] {
                            Label("AI's guess: \(reason)", icon: "sparkles").font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                        ForEach(speaker.samples, id: \.self) { sample in
                            Text("\u{201C}\(sample)\u{201D}").font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(3)
                        }
                    }
                }
            }
            .formStyle(.grouped)
            Divider().overlay(Theme.divider)
            HStack(spacing: 8) {
                if unnamed {
                    Button { Task { await suggest() } } label: {
                        if asking { Label("Asking AI…", icon: "hourglass") } else { Label("Suggest names with AI", icon: "sparkles") }
                    }
                    .buttonStyle(.quiet).disabled(asking)
                    .help("AI guesses from how people address each other. It only suggests: check each name before renaming.")
                }
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.quiet)
                Button("Rename") {
                    rename(CTTranscript.renaming(text, names))
                    for label in names.keys { CallTranscription.shared.dismissSuggestion(note: noteID, label: label) }
                    dismiss()
                }
                .keyboardShortcut(.defaultAction).buttonStyle(.prominent)
                .disabled(names.values.allSatisfy { $0.trimmingCharacters(in: .whitespaces).isEmpty })
            }
            .padding(12)
        }
        .frame(width: 480, height: 520)
        // AI's guesses from after the call open filled in, for you to check.
        .onAppear {
            for guess in CallTranscription.shared.suggestions[noteID] ?? [] where (names[guess.label] ?? "").isEmpty {
                names[guess.label] = guess.name
                reasons[guess.label] = guess.reason
            }
        }
    }

    private func suggest() async {
        asking = true
        error = nil
        defer { asking = false }
        await saveFirst()
        do {
            let answer = try await CTAI.ask(try session.client(), note: noteID, "speaker-names", minutes: 4)
            let found = (answer.speakers ?? []).filter { !$0.name.isEmpty }
            if found.isEmpty { error = "AI found no names in the transcript." }
            for guess in found where (names[guess.label] ?? "").isEmpty {
                names[guess.label] = guess.name
                reasons[guess.label] = guess.reason
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
#endif

#if os(macOS)
/// On a transcript note: AI's guess at each unnamed speaker, with Confirm (renames them throughout) and Not them.
struct SpeakerSuggestionsBar: View {
    var noteID: Int
    @Binding var text: String
    var change: () -> Void
    @State private var model = CallTranscription.shared

    private var pending: [CTAIAnswer.SpeakerName] {
        (model.suggestions[noteID] ?? []).filter { text.contains("**\($0.label)** (") }
    }

    var body: some View {
        if !pending.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(pending, id: \.label) { guess in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Lucide("sparkles", size: 13).foregroundStyle(Theme.accent)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(guess.label) is probably **\(guess.name)**").font(Theme.small)
                            if !guess.reason.isEmpty { Text(guess.reason).font(Theme.tiny).foregroundStyle(Theme.secondary).lineLimit(2) }
                        }
                        Spacer()
                        Button("Confirm") {
                            text = CTTranscript.renaming(text, [guess.label: guess.name])
                            model.dismissSuggestion(note: noteID, label: guess.label)
                        }
                        .buttonStyle(.prominent)
                        Button("Change…", action: change).buttonStyle(.quiet)
                        Button { model.dismissSuggestion(note: noteID, label: guess.label) } label: { Lucide("x") }
                            .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary).help("Not them: dismiss this guess")
                    }
                }
                Text("AI's guesses from how people address each other. Check before confirming.").font(Theme.tiny).foregroundStyle(Theme.tertiary)
            }
            .padding(.horizontal, 20).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.raised)
        }
    }
}
#endif

#if os(macOS)
/// Beside a meeting's Notes.md: its transcript, read-only here, following along while the call records.
struct MeetingTranscriptPane: View {
    var noteID: Int
    /// What is highlighted in the transcript (across as many paragraphs as you like), and what to do with it.
    @Binding var selection: String
    var makeTasks: () -> Void
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var model = CallTranscription.shared
    @State private var text = ""
    @State private var failed: String?

    /// Still recording (the heading says so), or the last chunks are still being transcribed.
    private var live: Bool { text.contains("\n*Recording since ") }
    private var filling: Bool { live || model.jobs.values.contains { $0.noteID == noteID && $0.stage != .done && $0.stage != .failed } }
    private var toConfirm: Int { (model.suggestions[noteID] ?? []).filter { text.contains("**\($0.label)** (") }.count }
    /// The transcript without its heading (the notes beside it have the same one).
    private var body_: String { text.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).dropFirst().joined() }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Label("Transcript", icon: "audio-lines").font(Theme.heading)
                if live {
                    Circle().fill(Theme.danger).frame(width: 7, height: 7)
                    Text("Live").font(Theme.tiny).foregroundStyle(Theme.secondary)
                }
                Spacer()
                Button("Open") { router.open(.note(noteID)) }.buttonStyle(.quiet)
                    .help("Open the transcript to rename speakers or edit it")
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
            if toConfirm > 0 {
                Button { router.open(.note(noteID)) } label: {
                    Label("\(toConfirm) speaker \(toConfirm == 1 ? "name" : "names") to confirm", icon: "sparkles").font(Theme.small)
                }
                .buttonStyle(.plain).foregroundStyle(Theme.accent).padding(.horizontal, 14).padding(.bottom, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Divider().overlay(Theme.divider)
            if let failed { Text(failed).font(Theme.small).foregroundStyle(Theme.danger).padding(14) }
            // One text view, so a highlight can run across paragraphs. New lines arrive at the bottom while recording: it follows them
            // (unless you have scrolled up to read).
            MarkdownTextEditor(text: .constant(body_), selection: $selection, selectionAction: (title: "Make tasks with AI", run: makeTasks),
                               readOnly: true, followEnd: filling)
        }
        .background(Theme.canvas)
        .task(id: model.noteUpdates) { await load() }
    }

    private func load() async {
        do {
            let note: PMNote = try await session.get("/notes/pm/\(noteID)")
            text = note.content ?? ""
            failed = nil
        } catch {
            failed = error.localizedDescription
        }
    }
}
#endif
