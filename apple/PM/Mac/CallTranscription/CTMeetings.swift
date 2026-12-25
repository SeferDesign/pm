#if os(macOS)
import Foundation
import os

/// One recorded meeting, saved as `job.json` beside its audio so processing picks up again after a quit.
nonisolated struct CTJob: Codable, Identifiable, Equatable, Sendable {
    enum Stage: String, Codable, Sendable { case recording, processing, done, failed }

    /// Also the folder's name under recordings/.
    var id: String
    var title: String
    var task: Int?
    var project: Int?
    var client: String?
    /// Who was on the call (from the calendar event), written on the Attendees line of Notes.md. Nil for meetings with none known.
    var attendees: [String]?
    var started: Date
    var ended: Date?
    var pauses: [CTTranscript.Pause] = []
    var modelID: String
    var summarize: Bool
    var noteID: Int?
    /// The meeting's Notes.md, for your own notes beside the transcript (nil for meetings recorded before there was one).
    var notesID: Int?
    /// The label for the mic's side: the recording account's name ("You" when it has none), looked up once.
    var speaker: String?
    /// The chunks closed so far (a whole recording made before chunking is one chunk).
    var chunks: [Chunk] = []
    /// The transcript so far.
    var lines: [CTTranscript.Line] = []
    /// How many call speakers are known (Speaker 1…N), each with a sample in samples/.
    var speakers = 0
    /// The note's text as pm last saved it, to tell what you changed since.
    var written: String?
    /// Renames you made in the note while it was filling in ("Speaker 2" → "Dana"), kept for the chunks still to come.
    var renames: [String: String] = [:]
    /// Parts that could not be transcribed, said at the end of the note.
    var failures: [String] = []
    var stage: Stage = .recording
    var error: String?
    var finished: Date?
    /// The note is where it belongs (moved into the meeting's folder, with Notes.md beside it). False while that is still to do,
    /// nil for meetings made before this was kept (nothing to do).
    var placed: Bool?
    /// It failed for a reason that may pass (pm was unreachable, or you were signed out), so the next launch tries it again.
    var retryable: Bool?

    nonisolated struct Chunk: Codable, Equatable, Sendable {
        var index: Int
        var mic: String
        var call: String
        var micStart: Double
        var callStart: Double
        /// Where it ends in the recording (seconds); nil for jobs saved before this was kept.
        var callEnd: Double?
        var done = false

        init(index: Int, mic: String, call: String, micStart: Double, callStart: Double, callEnd: Double? = nil, done: Bool = false) {
            (self.index, self.mic, self.call, self.micStart, self.callStart, self.callEnd, self.done) = (index, mic, call, micStart, callStart, callEnd, done)
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            index = try c.decode(Int.self, forKey: .index)
            mic = try c.decode(String.self, forKey: .mic)
            call = try c.decode(String.self, forKey: .call)
            micStart = try c.decodeIfPresent(Double.self, forKey: .micStart) ?? 0
            callStart = try c.decodeIfPresent(Double.self, forKey: .callStart) ?? 0
            callEnd = try c.decodeIfPresent(Double.self, forKey: .callEnd)
            done = try c.decodeIfPresent(Bool.self, forKey: .done) ?? false
        }
    }

    private enum CodingKeys: String, CodingKey {
        case id, title, task, project, client, attendees, started, ended, pauses, modelID, summarize, noteID, notesID, speaker, chunks, lines
        case speakers, written, renames, failures, stage, error, finished, placed, retryable
    }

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

nonisolated extension CTJob {
    /// Reads a job written by any version of pm: only the id and start are needed, and every other field has a default. (A job that
    /// stopped decoding after an update would be a recording that could never be finished.)
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        started = try c.decode(Date.self, forKey: .started)
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? "Meeting"
        task = try? c.decodeIfPresent(Int.self, forKey: .task)
        project = try? c.decodeIfPresent(Int.self, forKey: .project)
        client = try? c.decodeIfPresent(String.self, forKey: .client)
        ended = try? c.decodeIfPresent(Date.self, forKey: .ended)
        pauses = (try? c.decodeIfPresent([CTTranscript.Pause].self, forKey: .pauses)) ?? []
        modelID = try c.decodeIfPresent(String.self, forKey: .modelID) ?? CTCatalog.parakeet.id
        summarize = try c.decodeIfPresent(Bool.self, forKey: .summarize) ?? false
        noteID = try? c.decodeIfPresent(Int.self, forKey: .noteID)
        notesID = try? c.decodeIfPresent(Int.self, forKey: .notesID)
        speaker = try? c.decodeIfPresent(String.self, forKey: .speaker)
        chunks = (try? c.decodeIfPresent([Chunk].self, forKey: .chunks)) ?? []
        lines = (try? c.decodeIfPresent([CTTranscript.Line].self, forKey: .lines)) ?? []
        speakers = (try? c.decodeIfPresent(Int.self, forKey: .speakers)) ?? 0
        written = try? c.decodeIfPresent(String.self, forKey: .written)
        renames = (try? c.decodeIfPresent([String: String].self, forKey: .renames)) ?? [:]
        failures = (try? c.decodeIfPresent([String].self, forKey: .failures)) ?? []
        stage = (try? c.decodeIfPresent(Stage.self, forKey: .stage)) ?? .processing
        error = try? c.decodeIfPresent(String.self, forKey: .error)
        finished = try? c.decodeIfPresent(Date.self, forKey: .finished)
        placed = try? c.decodeIfPresent(Bool.self, forKey: .placed)
        retryable = try? c.decodeIfPresent(Bool.self, forKey: .retryable)
    }
}

/// The background work, one at a time: make a meeting's note, transcribe one of its chunks, or finish it.
enum CTWork: Equatable {
    case begin(String)
    case chunk(String, Int)
    case finish(String)

    var jobID: String {
        switch self {
        case .begin(let id), .chunk(let id, _), .finish(let id): id
        }
    }
}

/// What to record and where its note goes, chosen before recording (prefilled from the page the button is on).
struct CTRecordRequest: Identifiable, Equatable {
    let id = UUID()
    static let defaultTitle = "Meeting"
    var title: String = Self.defaultTitle
    var task: Int?
    var project: Int?
    var client: String?
    /// The calendar event the recording was suggested for (from a notification), which gives the title.
    var event: Event?
    /// Where AI or the names in the invitation think the note goes, and why: preselected in the sheet, for you to change.
    var suggestedClient: String?
    var suggestedProject: Int?
    var suggestionReason: String?
    /// The names of the people on the call, for the Attendees line of the meeting's Notes.md.
    var attendees: [String] = []
    /// Whether the note's place was fixed by the page (so the sheet does not offer a choice).
    var fixed: Bool { task != nil || project != nil || client != nil }

    struct Event: Equatable {
        var key: String
        var url: String?
        var provider: String?
    }
}

nonisolated struct CTPathBody: Encodable, Sendable {
    var path: String
}

/// POST /notes/pm at a given path (a meeting's folder), tied as given.
nonisolated struct CTNewNoteAtPath: Encodable, Sendable {
    var path: String
    var content: String
    var task: Int?
    var project: Int?
    var client: String?
    /// The notes of a recorded meeting wait for their follow-through (action items, a recap).
    var meeting = true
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
    nonisolated struct SpeakerName: Codable, Hashable, Sendable {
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
        throw Failure(errorDescription: "AI did not answer within \(minutes) minutes. Is the Mac helper running?")
    }
}

extension CallTranscription {
    // MARK: Recording

    /// Starts recording a meeting whose note goes where `request` says. The note is made straight away and fills in every minute or two.
    func startMeeting(_ request: CTRecordRequest) throws {
        guard isReady, !recorder.isRecording else { return }
        let started = Date()
        let id = "meeting-\(Int(started.timeIntervalSince1970))"
        let folder = installer.paths.recordings.appending(path: id, directoryHint: .isDirectory)
        try recorder.start(in: folder, micUID: micUID.isEmpty ? nil : micUID) { [weak self] chunk in self?.closed(chunk, of: id) }
        let title = request.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let job = CTJob(id: id, title: title.isEmpty ? "Meeting" : title, task: request.task, project: request.project, client: request.client,
                        attendees: request.attendees.isEmpty ? nil : request.attendees, started: started, modelID: modelID, summarize: summarize)
        job.write(to: folder)
        jobs[id] = job
        current = job
        UserDefaults.standard.set(true, forKey: "callTranscription.reminded")
        enqueue(.begin(id))
    }

    func pauseMeeting() {
        guard let id = current?.id, var job = jobs[id], !recorder.isPaused else { return }
        job.pauses.append(CTTranscript.Pause(at: recorder.elapsed(), length: 0))
        recorder.pause()
        save(job)
        pausedAt = Date()
    }

    func resumeMeeting() {
        guard let id = current?.id, var job = jobs[id], recorder.isPaused, let pausedAt, !job.pauses.isEmpty else { return }
        job.pauses[job.pauses.count - 1].length = Date().timeIntervalSince(pausedAt)
        recorder.resume()
        self.pausedAt = nil
        save(job)
    }

    /// Stops recording. Only the last chunk (up to 2.5 minutes) is left to transcribe, so the note is finished within seconds.
    func stopMeeting() {
        guard let id = current?.id, var job = jobs[id] else { return }
        if recorder.isPaused { resumeMeeting(); job = jobs[id] ?? job }
        job.ended = Date()
        job.stage = .processing
        save(job)
        current = nil
        // Hands over the last chunk (through `closed`), which queues it and then the finish.
        recorder.stop()
    }

    /// A chunk was closed while recording: remember it and transcribe it in the background.
    private func closed(_ chunk: CTRecorder.Chunk, of id: String) {
        guard !discarded.contains(id), var job = jobs[id] else { return }
        job.chunks.append(CTJob.Chunk(index: chunk.index, mic: chunk.mic.lastPathComponent, call: chunk.call.lastPathComponent,
                                      micStart: chunk.micStart, callStart: chunk.callStart, callEnd: chunk.callEnd))
        save(job)
        enqueue(.chunk(id, chunk.index))
        if chunk.final { enqueue(.finish(id)) }
    }

    func folder(_ job: CTJob) -> URL { installer.paths.recordings.appending(path: job.id, directoryHint: .isDirectory) }

    func save(_ job: CTJob) {
        // A meeting whose transcript was deleted stays gone: nothing may write its job or folder back.
        guard !discarded.contains(job.id) else { return }
        jobs[job.id] = job
        if current?.id == job.id { current = job }
        job.write(to: folder(job))
    }

    // MARK: Deleting

    /// A note was deleted. Your Notes.md just stops being linked to its meeting; the transcript going means the meeting is over: its
    /// recording stops, its processing is dropped and its audio is deleted, and nothing writes the note back.
    func noteDeleted(_ id: Int) {
        for job in jobs.values {
            if job.notesID == id {
                var kept = job
                kept.notesID = nil
                save(kept)
            }
            if job.noteID == id { discard(job.id) }
        }
        if suggestions.removeValue(forKey: id) != nil { storeSuggestions() }
    }

    /// Drops a meeting: stops it if it is still recording, forgets its queued work and deletes its folder (audio, samples, job).
    func discard(_ id: String) {
        discarded.insert(id)
        queue.removeAll { $0.jobID == id }
        if current?.id == id {
            // The recorder hands over its last chunk as it stops; `closed` ignores it now.
            recorder.stop()
            current = nil
            pausedAt = nil
        }
        let folder = installer.paths.recordings.appending(path: id, directoryHint: .isDirectory)
        jobs[id] = nil
        progress[id] = nil
        try? FileManager.default.removeItem(at: folder)
    }

    /// What deleting a meeting's transcript would also do, for the confirmation: nil when it is already finished.
    func warning(forTranscript id: Int) -> String? {
        guard let job = jobs.values.first(where: { $0.noteID == id }) else { return nil }
        switch job.stage {
        case .recording: return "This meeting is still recording. Deleting the transcript stops the recording and throws its audio away."
        case .processing: return "This meeting is still being transcribed. Deleting the transcript stops that and throws its audio away."
        case .done, .failed: return nil
        }
    }

    // MARK: Resuming

    /// A recording that could not be processed (the note could not be saved) is kept this long for you to recover, then deleted.
    static let failedKeepDays = 7

    func removeAudio(of chunk: CTJob.Chunk, in job: CTJob) {
        let folder = folder(job)
        for name in [chunk.mic, chunk.call] { try? FileManager.default.removeItem(at: folder.appending(path: name)) }
    }

    /// Deletes audio that has outlived its purpose: a finished meeting's after the keep setting (nothing is left when it is 0), a failed
    /// one's after `failedKeepDays`, and any folder that is not a meeting being worked on (a test, or one with no readable job).
    /// Never touches a meeting that is recording or being transcribed now.
    func cleanRecordings(now: Date = Date()) {
        let fm = FileManager.default
        let folders = (try? fm.contentsOfDirectory(at: installer.paths.recordings, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for folder in folders {
            let id = folder.lastPathComponent
            if jobs[id] != nil, jobs[id]?.stage == .recording || jobs[id]?.stage == .processing { continue }
            guard let job = CTJob.read(folder), !id.hasPrefix("test-") else {
                // Not a meeting: a Settings test, or one whose job cannot be read. An hour's grace in case one is being set up as this
                // runs. A folder that still holds a recording is never deleted unread: its audio may be all that is left of a meeting.
                if !id.hasPrefix("test-"), Self.holdsAudio(folder) {
                    CTLog.recording.error("Keeping \(id, privacy: .public): it has audio but its job.json cannot be read")
                    continue
                }
                let touched = (try? folder.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                if now.timeIntervalSince(touched) > 3_600 { try? fm.removeItem(at: folder) }
                continue
            }
            let age = now.timeIntervalSince(job.finished ?? job.started)
            switch job.stage {
            case .done: if age > Double(keepDays) * 86_400 { try? fm.removeItem(at: folder) }
            case .failed: if age > Double(Self.failedKeepDays) * 86_400 { try? fm.removeItem(at: folder) }
            case .recording, .processing: break
            }
        }
    }

    /// Whether a meeting's folder still has recorded audio in it (not counting speaker samples).
    nonisolated static func holdsAudio(_ folder: URL) -> Bool {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files.contains { $0.pathExtension == "wav" && $0.lastPathComponent != "stitched.wav" }
    }

    /// Picks up meetings a quit interrupted (recording or processing) and clears out recordings that are no longer needed.
    func resumePending() {
        guard !resumed else { return }
        resumed = true
        Task {
            if let me: CTMe = try? await Shared.session.get("/me") { accountName = CTTranscript.recorderLabel(me.user?.name) }
        }
        loadSuggestions()
        let fm = FileManager.default
        let folders = (try? fm.contentsOfDirectory(at: installer.paths.recordings, includingPropertiesForKeys: nil)) ?? []
        for folder in folders.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            guard var job = CTJob.read(folder), !folder.lastPathComponent.hasPrefix("test-") else { continue }
            switch job.stage {
            case .recording, .processing:
                if job.stage == .recording {
                    // A recording only stays in this stage if pm ended without stopping it (a crash, a power cut, a force quit).
                    CTLog.recording.error("Recovering \(job.id, privacy: .public): pm ended while it was recording")
                    Shared.session.show(.failure, "pm closed while recording \(job.title). What was recorded is being recovered and transcribed.")
                }
                job = Self.recover(job, in: folder)
                save(job)
                if job.noteID == nil { enqueue(.begin(job.id)) }
                for chunk in job.chunks where !chunk.done { enqueue(.chunk(job.id, chunk.index)) }
                enqueue(.finish(job.id))
            case .failed:
                // Failed for a reason that may have passed (pm was unreachable): try again now that it may not be, while the audio is kept.
                let age = Date().timeIntervalSince(job.finished ?? job.started)
                guard job.retryable == true, age < Double(Self.failedKeepDays) * 86_400, Self.holdsAudio(folder) else { continue }
                job.stage = .processing
                job.error = nil
                job.finished = nil
                job.retryable = nil
                save(job)
                if job.noteID == nil { enqueue(.begin(job.id)) }
                for chunk in job.chunks where !chunk.done { enqueue(.chunk(job.id, chunk.index)) }
                enqueue(.finish(job.id))
            case .done: break
            }
        }
        cleanRecordings()
    }

    /// A job a quit cut off: a recording made before chunking becomes one chunk, and the chunk that was open when recording stopped
    /// is added (as far as it got).
    nonisolated static func recover(_ start: CTJob, in folder: URL) -> CTJob {
        var job = start
        let fm = FileManager.default
        // The chunk that was open when pm ended was never closed, so its header says it is empty: set it from the file's size.
        for file in (try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] where file.pathExtension == "wav" {
            if CTAudio.repair(file) { CTLog.recording.notice("Repaired \(file.lastPathComponent, privacy: .public)") }
        }
        if job.chunks.isEmpty, fm.fileExists(atPath: folder.appending(path: "call.wav").path) {
            job.chunks = [CTJob.Chunk(index: 0, mic: "mic.wav", call: "call.wav", micStart: 0, callStart: 0)]
        }
        let next = (job.chunks.map(\.index).max() ?? -1) + 1
        let mic = CTRecorder.chunkName("mic", next), call = CTRecorder.chunkName("call", next)
        if fm.fileExists(atPath: folder.appending(path: call).path) {
            // Where the last closed chunk ended (its audio may already be gone: it is deleted as soon as it is transcribed).
            let start = job.chunks.last.map { $0.callEnd ?? $0.callStart + CTAudio.duration(folder.appending(path: $0.call)) } ?? 0
            job.chunks.append(CTJob.Chunk(index: next, mic: mic, call: call, micStart: start, callStart: start))
        }
        if job.stage == .recording {
            job.ended = (try? fm.attributesOfItem(atPath: folder.appending(path: call).path)[.modificationDate] as? Date)
                ?? job.started.addingTimeInterval(CTTranscript.wallOffset(job.chunks.last.map { $0.callStart } ?? 0, pauses: job.pauses))
            job.stage = .processing
        }
        return job
    }

    // MARK: Processing

    func enqueue(_ work: CTWork) {
        guard !queue.contains(work), !discarded.contains(work.jobID) else { return }
        queue.append(work)
        if progress[work.jobID] == nil { progress[work.jobID] = (0, "Starting…") }
        guard worker == nil else { return }
        worker = Task { [weak self] in
            while let self, !self.queue.isEmpty {
                let next = self.queue.removeFirst()
                await self.run(next)
            }
            self?.worker = nil
        }
    }

    /// How long to wait before the `attempt`th retry (5, 10, 20, 40, then a minute), and how many retries before giving up (about half an hour).
    nonisolated static func backoff(_ attempt: Int) -> Double { min(60, 5 * pow(2, Double(max(0, attempt - 1)))) }
    nonisolated static let maxRetries = 30

    /// Whether an error is one that may pass: pm not reachable, a server hiccup, or being signed out (which signing in cures). A note that
    /// is gone, or a request pm refuses, is not: trying again would only fail the same way.
    nonisolated static func isRetryable(_ error: Error) -> Bool {
        if error is URLError { return true }
        switch error as? APIError {
        case .offline, .unauthorized: return true
        case .server(let status, _): return status >= 500 || status == 408 || status == 429
        default: return false
        }
    }

    private func run(_ work: CTWork) async {
        var attempt = 0
        while true {
            guard !discarded.contains(work.jobID), var job = jobs[work.jobID] else { return }
            do {
                try await perform(work, &job)
                return
            } catch is CancellationError {
                return
            } catch {
                // The transcript was deleted (here, or on the web) while this ran: there is nothing left to fill in.
                if discarded.contains(job.id) { return }
                if case APIError.server(404, _) = error, job.noteID != nil {
                    discard(job.id)
                    return
                }
                // pm could not be reached (offline, restarting, signed out): the recording carries on and the work waits, in order, for pm.
                if Self.isRetryable(error), attempt < Self.maxRetries {
                    attempt += 1
                    let wait = Self.backoff(attempt)
                    CTLog.recording.error("\(job.id, privacy: .public): \(error.localizedDescription, privacy: .public); retrying in \(wait, privacy: .public) s")
                    progress[job.id] = (progress[job.id]?.0 ?? 0, "Waiting for pm… trying again in \(Int(wait)) s")
                    try? await Task.sleep(for: .seconds(wait))
                    if Task.isCancelled { return }
                    continue
                }
                // The note could not be made or saved: keep the audio and say so.
                job.stage = .failed
                job.error = error.localizedDescription
                job.finished = Date()
                job.retryable = Self.isRetryable(error)
                save(job)
                queue.removeAll { $0.jobID == job.id }
                progress[job.id] = nil
                Shared.session.show(.failure, "Could not transcribe \(job.title): \(error.localizedDescription) The recording is kept for \(Self.failedKeepDays) days (Settings → Call Transcription → Show in Finder), then deleted.")
                return
            }
        }
    }

    private func perform(_ work: CTWork, _ job: inout CTJob) async throws {
        let api = try Shared.session.client()
        try await prepare(&job, api)
        switch work {
        case .begin: break
        case .chunk(_, let index):
            guard let position = job.chunks.firstIndex(where: { $0.index == index }) else { break }
            if !job.chunks[position].done {
                try await transcribe(&job, chunk: position)
                // Its words are in the job now, even if the note cannot take them yet: a retry only has to save them.
                save(job)
            }
            let text = "Transcribed up to \(CTClock.text(job.chunks[position].callStart + CTAudio.duration(callFile(job, job.chunks[position]))))"
            progress[job.id] = (0.95, "Updating the note…")
            try await update(&job, api)
            if job.stage == .recording { progress[job.id] = (0, text) }
            save(job)
            // Its words are in the note: the audio is not needed (unless you chose to keep recordings).
            if keepDays == 0 { removeAudio(of: job.chunks[position], in: job) }
        case .finish:
            try await finish(&job, api)
            return
        }
        save(job)
    }

    /// Makes the note (so it is there from the start) and looks up the name for your side, once.
    private func prepare(_ job: inout CTJob, _ api: APIClient) async throws {
        if job.speaker == nil {
            // An older server without /me, or the shared token: "You".
            let me: CTMe? = try? await api.get("/me")
            job.speaker = CTTranscript.recorderLabel(me?.user?.name)
            accountName = job.speaker
        }
        guard job.noteID == nil else {
            // An earlier attempt made the note but pm dropped out before it was moved into the meeting's folder: finish that.
            if job.placed == false, let note = job.noteID {
                let first: PMNote = try await api.get("/notes/pm/\(note)")
                try await place(&job, first, api)
            }
            return
        }
        progress[job.id] = (0, "Making the notes…")
        let content = render(job)
        // Made where its ties put it (so pm works out the client's and project's folders), then moved into the meeting's own folder.
        let first: PMNote = try await api.send("POST", "/notes/pm", body: CTNewNoteBody(
            title: job.title, content: content, task: job.task, project: job.project, client: job.client))
        job.noteID = first.id
        job.written = first.content ?? content
        job.placed = false
        save(job)
        try await place(&job, first, api)
    }

    /// Moves the new transcript into the meeting's own folder and makes Notes.md beside it. Its own step so that, if pm drops out
    /// between the two, a retry finishes the job rather than skipping it.
    private func place(_ job: inout CTJob, _ first: PMNote, _ api: APIClient) async throws {
        let base = (first.path as NSString).deletingLastPathComponent
        let name = CTMeeting.folderName(job.title, job.started)
        for attempt in 1...20 {
            let folder = attempt == 1 ? name : "\(name) \(attempt)"
            do {
                let _: PMNote = try await api.send("PUT", "/notes/pm/\(first.id)", body: CTPathBody(path: CTMeeting.path(base: base, folder: folder, file: CTMeeting.transcriptFile)))
                let notes: PMNote = try await api.send("POST", "/notes/pm", body: CTNewNoteAtPath(
                    path: CTMeeting.path(base: base, folder: folder, file: CTMeeting.notesFile),
                    content: CTMeeting.notesTemplate(title: job.title, started: job.started, attendees: job.attendees ?? []), task: job.task, project: job.project, client: job.client))
                job.notesID = notes.id
                break
            } catch APIError.server(409, _) where attempt < 20 {
                continue
            }
        }
        job.placed = true
        save(job)
        Shared.session.didChangeData()
        // Your notes open with the transcript beside them.
        if job.stage == .recording, let notes = job.notesID {
            Shared.router.open(.note(notes))
            MainWindow.show()
        }
    }

    private func render(_ job: CTJob) -> String {
        let text = CTTranscript.markdown(title: job.title, lines: job.lines, started: job.started, ended: job.stage == .recording ? nil : job.ended,
                                         pauses: job.pauses, you: job.speaker ?? "You", label: job.notesID == nil && job.noteID != nil ? nil : "Transcript")
        return CTTranscript.renaming(text, job.renames)
    }

    /// Transcribes one chunk: both sides, then the call's voices, matched to the speakers heard so far by putting each one's sample in
    /// front of the chunk. (The note is brought up to date by the caller.)
    private func transcribe(_ job: inout CTJob, chunk position: Int) async throws {
        let chunk = job.chunks[position]
        let folder = folder(job)
        let id = job.id
        let span = "\(CTClock.text(chunk.callStart))–"
        let stage = { [weak self] (fraction: Double, text: String) in self?.progress[id] = (fraction, text) }
        let engine = CTEngine(paths: installer.paths, model: CTCatalog.speechModel(job.modelID))
        do {
            guard installer.isInstalled(engine.model.component) else { throw CTCaptureError("The speech model is not installed (Settings → Call Transcription).") }
            stage(0.1, "Transcribing from \(span)…")
            let mic = try await engine.transcribe(folder.appending(path: chunk.mic)).map { CTSegment(start: $0.start + chunk.micStart, end: $0.end + chunk.micStart, text: $0.text) }
            stage(0.4, "Transcribing the call from \(span)…")
            let callFile = folder.appending(path: chunk.call)
            let local = try await engine.transcribe(callFile)
            var callLines: [CTTranscript.Line] = []
            if !local.isEmpty {
                stage(0.7, "Telling the speakers apart…")
                let turns = try await speakers(in: callFile, job: &job, engine: engine)
                let fallback = job.lines.last { $0.speaker != .you }?.speaker ?? .other(max(1, job.speakers))
                if job.speakers == 0, turns.isEmpty { job.speakers = 1 }
                callLines = local.map { segment in
                    let speaker: CTTranscript.Speaker = turns.isEmpty ? fallback : .other(CTTranscript.speaker(for: segment, in: turns))
                    return CTTranscript.Line(speaker: speaker, start: segment.start + chunk.callStart, end: segment.end + chunk.callStart, text: segment.text)
                }
            }
            let call = callLines.map { CTSegment(start: $0.start, end: $0.end, text: $0.text) }
            job.lines = CTTranscript.appending(CTTranscript.merge(mic: mic, callLines: callLines, call: call), to: job.lines)
        } catch let error as CancellationError {
            throw error
        } catch {
            job.failures.append("From \(span): \(error.localizedDescription)")
        }
        job.chunks[position].done = true
    }

    private func callFile(_ job: CTJob, _ chunk: CTJob.Chunk) -> URL { folder(job).appending(path: chunk.call) }

    /// The chunk's diarization in Speaker 1…N numbers that carry over from earlier chunks. A new voice gets the next number and a
    /// sample (its longest turn, up to 10 s) for the chunks after.
    private func speakers(in chunk: URL, job: inout CTJob, engine: CTEngine) async throws -> [CTSpeakerTurn] {
        let folder = folder(job)
        let samples = folder.appending(path: "samples", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: samples, withIntermediateDirectories: true)
        let known = (1...max(1, job.speakers)).compactMap { number -> (Int, URL)? in
            let url = samples.appending(path: "speaker-\(number).wav")
            return job.speakers > 0 && FileManager.default.fileExists(atPath: url.path) ? (number, url) : nil
        }
        let stitched = folder.appending(path: "stitched.wav")
        defer { try? FileManager.default.removeItem(at: stitched) }
        let layout = try CTAudio.stitch(references: known, chunk: chunk, into: stitched)
        let raw = try await engine.diarize(stitched)
        let turns = CTTranscript.mapChunk(turns: raw, references: layout.references, chunkStart: layout.chunkStart, known: job.speakers)
        let newcomers = Set(turns.map(\.speaker)).filter { $0 > job.speakers }.sorted()
        for number in newcomers {
            if let span = CTTranscript.sample(for: number, in: turns) {
                try? CTAudio.write(CTAudio.read(chunk, from: span.start, to: span.end), to: samples.appending(path: "speaker-\(number).wav"))
            }
        }
        job.speakers = max(job.speakers, newcomers.last ?? 0)
        return turns
    }

    /// Saves the transcript so far into the note, keeping what you typed and any speakers you renamed meanwhile.
    private func update(_ job: inout CTJob, _ api: APIClient) async throws {
        guard let note = job.noteID else { return }
        var outcome = (job.written ?? "", job.renames)
        let snapshot = job
        try await edit(api, note: note) { [self] current in
            let result = CTTranscript.reconcile(current: current, written: snapshot.written, renames: snapshot.renames, you: snapshot.speaker) { renames in
                var renamed = snapshot
                renamed.renames = renames
                return self.render(renamed)
            }
            outcome = (result.content, result.renames)
            return result.content
        }
        job.written = outcome.0
        job.renames = outcome.1
        noteUpdated(note)
    }

    /// After the last chunk: the note's final header, any parts that failed, the AI summary and the AI's guess at names (if on), then
    /// the audio goes (unless kept).
    private func finish(_ job: inout CTJob, _ api: APIClient) async throws {
        guard !job.chunks.contains(where: { !$0.done }) else { return }
        if job.stage == .recording { job.stage = .processing }
        job.ended = job.ended ?? Date()
        progress[job.id] = (0.97, "Finishing the note…")
        try await update(&job, api)
        let note = job.noteID!
        if !job.failures.isEmpty {
            let failures = job.failures
            try await edit(api, note: note) { $0 + "\n*Parts of the recording could not be transcribed:* " + failures.joined(separator: "; ") + "\n" }
        }
        if job.summarize, !job.lines.isEmpty {
            progress[job.id] = (0.98, "Summarising with AI…")
            do {
                let answer = try await CTAI.ask(api, note: note, "call-summary")
                if let summary = answer.summary {
                    let text = CTTranscript.summaryMarkdown(summary: summary.summary, decisions: summary.decisions, actionItems: summary.actionItems)
                    try await edit(api, note: note) { CTTranscript.inserting(summary: text, into: $0) }
                }
            } catch {
                Shared.session.show(.failure, "The transcript is saved, but the AI summary failed: \(error.localizedDescription)")
            }
        }
        job.stage = .done
        job.finished = Date()
        save(job)
        progress[job.id] = nil
        noteUpdated(note)
        Shared.session.didChangeData()
        Shared.session.show(.success, "Transcribed \(job.title)")
        if keepDays == 0 { try? FileManager.default.removeItem(at: folder(job)) }
        cleanRecordings()
        if autoSuggest, job.speakers > 0 { await suggestNames(note: note, api) }
    }

    // MARK: Speaker names

    /// Asks AI who Speaker 1, 2… are; its guesses show on the note as one-click Confirm bars. Quietly does nothing when AI is not
    /// available (pm agent offline, or a server without these routes).
    func suggestNames(note: Int, _ api: APIClient) async {
        guard let answer = try? await CTAI.ask(api, note: note, "speaker-names", minutes: 4) else { return }
        let found = (answer.speakers ?? []).filter { !$0.name.isEmpty }
        guard !found.isEmpty else { return }
        suggestions[note] = found
        storeSuggestions()
        noteUpdated(note)
    }

    func dismissSuggestion(note: Int, label: String) {
        suggestions[note]?.removeAll { $0.label == label }
        if suggestions[note]?.isEmpty == true { suggestions[note] = nil }
        storeSuggestions()
    }

    private var suggestionsFile: URL { installer.paths.root.appending(path: "suggestions.json") }

    func loadSuggestions() {
        guard let data = try? Data(contentsOf: suggestionsFile),
              let stored = try? JSONDecoder().decode([String: [CTAIAnswer.SpeakerName]].self, from: data) else { return }
        suggestions = Dictionary(uniqueKeysWithValues: stored.compactMap { key, value in Int(key).map { ($0, value) } })
    }

    private func storeSuggestions() {
        let stored = Dictionary(uniqueKeysWithValues: suggestions.map { (String($0.key), $0.value) })
        try? FileManager.default.createDirectory(at: installer.paths.root, withIntermediateDirectories: true)
        try? JSONEncoder().encode(stored).write(to: suggestionsFile, options: .atomic)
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
