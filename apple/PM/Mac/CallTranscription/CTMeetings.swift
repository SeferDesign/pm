#if os(macOS)
import Foundation

/// One recorded meeting, saved as `job.json` beside its audio so processing picks up again after a quit.
nonisolated struct CTJob: Codable, Identifiable, Equatable, Sendable {
    enum Stage: String, Codable, Sendable { case recording, processing, done, failed }

    /// Also the folder's name under recordings/.
    var id: String
    var title: String
    var task: Int?
    var project: Int?
    var client: String?
    var started: Date
    var ended: Date?
    var pauses: [CTTranscript.Pause] = []
    var modelID: String
    var summarize: Bool
    var noteID: Int?
    /// The label for the mic's side: the recording account's name ("You" when it has none), looked up once.
    var speaker: String?
    var stage: Stage = .recording
    var error: String?
    var finished: Date?

    static func file(in folder: URL) -> URL { folder.appending(path: "job.json") }

    static func read(_ folder: URL) -> CTJob? {
        guard let data = try? Data(contentsOf: file(in: folder)) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(CTJob.self, from: data)
    }

    func write(to folder: URL) {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        try? encoder.encode(self).write(to: Self.file(in: folder), options: .atomic)
    }
}

/// What to record and where its note goes, chosen before recording (prefilled from the page the button is on).
struct CTRecordRequest: Identifiable, Equatable {
    let id = UUID()
    var title: String = "Meeting"
    var task: Int?
    var project: Int?
    var client: String?
    /// Whether the note's place was fixed by the page (so the sheet does not offer a choice).
    var fixed: Bool { task != nil || project != nil || client != nil }
}

nonisolated struct CTNewNoteBody: Encodable, Sendable {
    var title: String
    var content: String
    var task: Int?
    var project: Int?
    var client: String?
}

/// GET /me: who the app is signed in as (nil for the shared access token).
nonisolated struct CTMe: Decodable, Sendable {
    nonisolated struct User: Decodable, Sendable {
        var name: String?
        var email: String?
    }
    var user: User?
}

/// GET /notes/pm/ai/:launch: an AI summary of a call, or its guess at the speakers' names.
nonisolated struct CTAIAnswer: Decodable, Sendable {
    nonisolated struct Summary: Decodable, Sendable {
        var summary: String
        var decisions: [String]
        var actionItems: [String]
    }
    nonisolated struct SpeakerName: Decodable, Hashable, Sendable {
        var label: String
        var name: String
        var reason: String
    }

    var status: String
    var summary: Summary?
    var speakers: [SpeakerName]?
    var message: String?

    var isFinished: Bool { ["done", "failed", "expired"].contains(status) }
}

/// Starts an AI question about a note's transcript and waits for pm agent's answer (up to `minutes`).
nonisolated enum CTAI {
    struct Failure: LocalizedError {
        var errorDescription: String?
    }

    static func ask(_ api: APIClient, note: Int, _ kind: String, minutes: Int = 5) async throws -> CTAIAnswer {
        let queued: NoteQuestion = try await api.send("POST", "/notes/pm/\(note)/\(kind)", body: [String: String]())
        for _ in 0..<(minutes * 30) {
            try await Task.sleep(for: .seconds(2))
            let answer: CTAIAnswer = try await api.get("/notes/pm/ai/\(queued.id)")
            guard answer.isFinished else { continue }
            guard answer.status == "done" else { throw Failure(errorDescription: answer.message ?? "AI could not answer.") }
            return answer
        }
        throw Failure(errorDescription: "AI did not answer within \(minutes) minutes. Is pm agent running?")
    }
}

extension CallTranscription {
    static let placeholder = "*Processing the recording… This note fills in with the transcript when it is done.*"

    // MARK: Recording

    /// Starts recording a meeting whose note goes where `request` says.
    func startMeeting(_ request: CTRecordRequest) throws {
        guard isReady, !recorder.isRecording else { return }
        let started = Date()
        let id = "meeting-\(Int(started.timeIntervalSince1970))"
        let folder = installer.paths.recordings.appending(path: id, directoryHint: .isDirectory)
        try recorder.start(in: folder, micUID: micUID.isEmpty ? nil : micUID)
        let title = request.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let job = CTJob(id: id, title: title.isEmpty ? "Meeting" : title, task: request.task, project: request.project, client: request.client,
                        started: started, modelID: modelID, summarize: summarize)
        job.write(to: folder)
        current = job
        UserDefaults.standard.set(true, forKey: "callTranscription.reminded")
    }

    func pauseMeeting() {
        guard var job = current, !recorder.isPaused else { return }
        job.pauses.append(CTTranscript.Pause(at: recorder.elapsed(), length: 0))
        recorder.pause()
        current = job
        pausedAt = Date()
    }

    func resumeMeeting() {
        guard var job = current, recorder.isPaused, let pausedAt, !job.pauses.isEmpty else { return }
        job.pauses[job.pauses.count - 1].length = Date().timeIntervalSince(pausedAt)
        recorder.resume()
        self.pausedAt = nil
        current = job
        job.write(to: folder(job))
    }

    /// Stops recording and starts processing: the note appears straight away and fills in when transcription finishes.
    func stopMeeting() {
        guard var job = current else { return }
        if recorder.isPaused { resumeMeeting(); job = current ?? job }
        recorder.stop()
        job.ended = Date()
        job.stage = .processing
        job.write(to: folder(job))
        current = nil
        enqueue(job)
    }

    func folder(_ job: CTJob) -> URL { installer.paths.recordings.appending(path: job.id, directoryHint: .isDirectory) }

    // MARK: Processing

    /// Picks up meetings a quit interrupted (recording or processing) and clears out recordings older than the keep setting.
    func resumePending() {
        guard !resumed else { return }
        resumed = true
        Task {
            if let me: CTMe = try? await Shared.session.get("/me") { accountName = CTTranscript.recorderLabel(me.user?.name) }
        }
        let fm = FileManager.default
        let folders = (try? fm.contentsOfDirectory(at: installer.paths.recordings, includingPropertiesForKeys: nil)) ?? []
        for folder in folders.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            if folder.lastPathComponent.hasPrefix("test-") { try? fm.removeItem(at: folder); continue }
            guard var job = CTJob.read(folder) else { continue }
            switch job.stage {
            case .recording, .processing:
                // A recording cut off by a quit is processed as far as it got.
                if job.stage == .recording {
                    job.ended = (try? fm.attributesOfItem(atPath: folder.appending(path: "call.wav").path)[.modificationDate] as? Date) ?? Date()
                    job.stage = .processing
                    job.write(to: folder)
                }
                enqueue(job)
            case .done, .failed:
                let age = Date().timeIntervalSince(job.finished ?? job.started)
                if job.stage == .done, age > Double(keepDays) * 86_400 { try? fm.removeItem(at: folder) }
            }
        }
    }

    private func enqueue(_ job: CTJob) {
        queue.append(job)
        progress[job.id] = (0, "Waiting…")
        guard worker == nil else { return }
        worker = Task { [weak self] in
            while let self, !self.queue.isEmpty {
                let next = self.queue.removeFirst()
                await self.process(next)
            }
            self?.worker = nil
        }
    }

    private func process(_ start: CTJob) async {
        var job = start
        let folder = folder(job)
        let stage = { [weak self] (fraction: Double, text: String) in self?.progress[job.id] = (fraction, text) }
        do {
            let api = try Shared.session.client()
            // The note first, so it is there while the transcript is made.
            if job.noteID == nil {
                stage(0.02, "Making the note…")
                let note: PMNote = try await api.send("POST", "/notes/pm", body: CTNewNoteBody(
                    title: job.title, content: "# \(job.title)\n\n\(Self.placeholder)\n", task: job.task, project: job.project, client: job.client))
                job.noteID = note.id
                job.write(to: folder)
                Shared.session.didChangeData()
            }
            if job.speaker == nil {
                // An older server without /me, or the shared token: "You".
                let me: CTMe? = try? await api.get("/me")
                job.speaker = CTTranscript.recorderLabel(me?.user?.name)
                accountName = job.speaker
                job.write(to: folder)
            }
            let engine = CTEngine(paths: installer.paths, model: CTCatalog.speechModel(job.modelID))
            guard installer.isInstalled(engine.model.component) else { throw CTCaptureError("The speech model is not installed. Install it in Settings → Call Transcription.") }
            stage(0.05, "Transcribing your side…")
            let mic = try await engine.transcribe(folder.appending(path: "mic.wav"))
            stage(0.35, "Transcribing the call…")
            let call = try await engine.transcribe(folder.appending(path: "call.wav"))
            stage(0.7, "Telling the speakers apart…")
            let turns = call.isEmpty ? [] : try await engine.diarize(folder.appending(path: "call.wav"))
            stage(0.95, "Saving the note…")
            let lines = CTTranscript.merge(mic: mic, call: call, turns: turns)
            let markdown = CTTranscript.markdown(title: job.title, lines: lines, started: job.started, ended: job.ended ?? Date(), pauses: job.pauses,
                                                   you: job.speaker ?? "You")
            try await fill(api, note: job.noteID!, with: markdown)
            if job.summarize, !lines.isEmpty {
                stage(0.97, "Summarising with AI…")
                do {
                    let answer = try await CTAI.ask(api, note: job.noteID!, "call-summary")
                    if let summary = answer.summary {
                        let text = CTTranscript.summaryMarkdown(summary: summary.summary, decisions: summary.decisions, actionItems: summary.actionItems)
                        try await edit(api, note: job.noteID!) { CTTranscript.inserting(summary: text, into: $0) }
                    }
                } catch {
                    Shared.session.show(.failure, "The transcript is saved, but the AI summary failed: \(error.localizedDescription)")
                }
            }
            job.stage = .done
            job.finished = Date()
            job.error = nil
            job.write(to: folder)
            // The audio goes once the note has the transcript, unless you keep recordings for a while.
            if keepDays == 0 { try? FileManager.default.removeItem(at: folder) }
            Shared.session.show(.success, "Transcribed \(job.title)")
        } catch is CancellationError {
            return
        } catch {
            job.stage = .failed
            job.error = error.localizedDescription
            job.finished = Date()
            job.write(to: folder)
            if let id = job.noteID, let api = try? Shared.session.client() {
                try? await edit(api, note: id) { $0.replacingOccurrences(of: Self.placeholder, with: "*Transcription failed: \(error.localizedDescription) The recording is kept in Settings → Call Transcription → Show in Finder.*") }
            }
            Shared.session.show(.failure, "Could not transcribe \(job.title): \(error.localizedDescription)")
        }
        progress[job.id] = nil
        if let id = job.noteID { updatedNote = id }
        Shared.session.didChangeData()
    }

    /// Puts the transcript in the note. If the note is still just the placeholder it is replaced; if you wrote in it meanwhile,
    /// the transcript takes the placeholder's place (or goes at the end) and your text stays.
    private func fill(_ api: APIClient, note: Int, with markdown: String) async throws {
        try await edit(api, note: note) { current in
            let body = markdown.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).last.map(String.init) ?? markdown
            let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.hasPrefix("# "), trimmed.hasSuffix(Self.placeholder), trimmed.components(separatedBy: "\n").count <= 3 { return markdown }
            if current.contains(Self.placeholder) { return current.replacingOccurrences(of: Self.placeholder, with: body.trimmingCharacters(in: .newlines)) }
            return current + "\n\n" + body
        }
    }

    /// Reads the note, changes its text, and saves it against the version read (trying again if it changed in between).
    private func edit(_ api: APIClient, note: Int, _ change: (String) -> String) async throws {
        for attempt in 0..<3 {
            let current: PMNote = try await api.get("/notes/pm/\(note)")
            do {
                let _: PMNote = try await api.send("PUT", "/notes/pm/\(note)", body: NoteSaveBody(content: change(current.content ?? ""), baseVersion: current.version))
                return
            } catch APIError.server(409, _) where attempt < 2 {
                continue
            }
        }
    }
}
#endif
