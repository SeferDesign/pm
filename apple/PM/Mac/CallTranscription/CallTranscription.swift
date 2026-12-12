#if os(macOS)
import Foundation
import Observation

/// Call Transcription's state for the whole app: what is installed, the permissions, the chosen model and microphone, and the
/// five-second test. Recording and transcribing all happen on this Mac.
@MainActor @Observable
final class CallTranscription {
    static let shared = CallTranscription()

    let installer: CTInstaller
    let recorder = CTRecorder()
    private(set) var microphone: CTPermission = .notAsked
    private(set) var systemAudio: CTPermission = .notAsked
    private(set) var inputs: [CTInputDevice] = []
    private(set) var test: TestState = .idle

    var modelID: String {
        didSet { UserDefaults.standard.set(modelID, forKey: "callTranscription.model") }
    }
    /// The microphone's device UID; empty for the system default.
    var micUID: String {
        didSet { UserDefaults.standard.set(micUID, forKey: "callTranscription.mic") }
    }

    var model: CTSpeechModel { CTCatalog.speechModel(modelID) }

    /// Days to keep a meeting's audio after its note is made (0: delete it straight away).
    var keepDays: Int {
        didSet { UserDefaults.standard.set(keepDays, forKey: "callTranscription.keepDays") }
    }
    /// Whether a finished transcript gets an AI summary (Summary, Decisions, Action items) above it.
    var summarize: Bool {
        didSet { UserDefaults.standard.set(summarize, forKey: "callTranscription.summarize") }
    }
    /// Whether the "tell everyone you are recording" reminder shows before every recording, not just the first.
    var remindEveryTime: Bool {
        didSet { UserDefaults.standard.set(remindEveryTime, forKey: "callTranscription.remindEveryTime") }
    }
    /// Whether a notification offers to record a meeting with a video call as it is about to start.
    var suggestMeetings: Bool {
        didSet { UserDefaults.standard.set(suggestMeetings, forKey: "callTranscription.suggestMeetings") }
    }
    /// How many minutes before a meeting starts that notification comes.
    var suggestLead: Int {
        didSet { UserDefaults.standard.set(suggestLead, forKey: "callTranscription.suggestLead") }
    }
    var showsReminder: Bool { remindEveryTime || !UserDefaults.standard.bool(forKey: "callTranscription.reminded") }

    /// The meeting being recorded.
    var current: CTJob?
    var pausedAt: Date?
    /// A Record button was pressed: the main window shows the sheet for it.
    var recordRequest: CTRecordRequest?
    /// Meetings being transcribed, by job id: how far along (0…1) and what is happening.
    var progress: [String: (Double, String)] = [:]
    /// The last note a meeting filled in, so an open editor can reload it.
    var updatedNote: Int?
    /// Counts every such update (the same note fills in again and again).
    var noteUpdates = 0

    func noteUpdated(_ id: Int) {
        updatedNote = id
        noteUpdates += 1
    }
    var queue: [CTWork] = []
    var worker: Task<Void, Never>?
    /// Meetings being recorded or transcribed, by id (each also saved as job.json beside its audio).
    var jobs: [String: CTJob] = [:]
    /// AI's guesses at a transcript note's speakers, by note id, until you confirm or dismiss them.
    var suggestions: [Int: [CTAIAnswer.SpeakerName]] = [:]
    /// Whether AI guesses the speakers' names after each call (shown on the note to confirm).
    var autoSuggest: Bool {
        didSet { UserDefaults.standard.set(autoSuggest, forKey: "callTranscription.autoSuggest") }
    }
    var resumed = false
    /// Meetings whose transcript was deleted: nothing may queue, run or save for them again.
    var discarded: Set<String> = []
    /// The signed-in account's name, which labels your side of a transcript ("You" when the account has none).
    var accountName: String?

    enum TestState: Equatable {
        case idle
        case recording(Date)
        case transcribing
        case passed(Result)
        case failed(String)
    }

    struct Result: Equatable {
        var mic: String
        var call: String
        var speakers: Int
        var micPeak: Float
        var callPeak: Float
        var seconds: Double
    }

    init(installer: CTInstaller = CTInstaller()) {
        self.installer = installer
        modelID = UserDefaults.standard.string(forKey: "callTranscription.model") ?? CTCatalog.parakeet.id
        micUID = UserDefaults.standard.string(forKey: "callTranscription.mic") ?? ""
        keepDays = UserDefaults.standard.integer(forKey: "callTranscription.keepDays")
        summarize = UserDefaults.standard.bool(forKey: "callTranscription.summarize")
        remindEveryTime = UserDefaults.standard.bool(forKey: "callTranscription.remindEveryTime")
        autoSuggest = UserDefaults.standard.object(forKey: "callTranscription.autoSuggest") as? Bool ?? true
        suggestMeetings = UserDefaults.standard.object(forKey: "callTranscription.suggestMeetings") as? Bool ?? true
        suggestLead = UserDefaults.standard.object(forKey: "callTranscription.suggestLead") as? Int ?? 2
        refresh()
    }

    /// Reads the permissions and microphones again (after a visit to System Settings, say).
    func refresh() {
        microphone = CTPermission.microphone
        systemAudio = CTPermission.systemAudio
        inputs = CTAudioDevices.inputs()
        installer.recover()
    }

    var capturesAllowed: Bool { microphone == .granted && systemAudio == .granted }

    /// Steps 1 to 4 are done, so recording can start.
    var isReady: Bool {
        capturesAllowed && installer.isInstalled(CTCatalog.engine) && installer.isInstalled(model.component)
            && installer.isInstalled(CTCatalog.speakers)
    }

    func requestMicrophone() async { microphone = await CTPermission.requestMicrophone() }

    func requestSystemAudio() async { systemAudio = await CTPermission.requestSystemAudio() }

    /// Records five seconds of both sources (saying a sentence aloud through another process, so the call audio has speech in it
    /// even with nothing playing), transcribes both, finds the speakers in the call audio, then deletes the recording.
    func runTest(speak: Bool) async {
        guard isReady, !recorder.isRecording else { return }
        let folder = installer.paths.recordings.appending(path: "test-\(Int(Date().timeIntervalSince1970))", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: folder) }
        do {
            try recorder.start(in: folder, micUID: micUID.isEmpty ? nil : micUID)
        } catch {
            test = .failed(error.localizedDescription)
            return
        }
        test = .recording(Date())
        var voice: Process?
        if speak {
            try? await Task.sleep(for: .milliseconds(400))
            let say = Process()
            say.executableURL = URL(fileURLWithPath: "/usr/bin/say")
            say.arguments = ["This is p m, checking that call transcription can hear your Mac."]
            try? say.run()
            voice = say
        }
        try? await Task.sleep(for: .seconds(speak ? 4.6 : 5))
        voice?.terminate()
        let micPeak = recorder.micPeak
        let callPeak = recorder.callPeak
        guard let tracks = recorder.stop() else { return }
        test = .transcribing
        let engine = CTEngine(paths: installer.paths, model: model)
        let started = Date()
        do {
            let mic = try await engine.transcribe(tracks.mic)
            let call = try await engine.transcribe(tracks.call)
            let turns = try await engine.diarize(tracks.call)
            test = .passed(Result(mic: mic.map(\.text).joined(separator: " "), call: call.map(\.text).joined(separator: " "),
                                  speakers: Set(turns.map(\.speaker)).count, micPeak: micPeak, callPeak: callPeak,
                                  seconds: Date().timeIntervalSince(started)))
        } catch {
            test = .failed(error.localizedDescription)
        }
    }

    /// Recording can start: everything is installed and nothing is being recorded.
    var canRecord: Bool { isReady && !recorder.isRecording }

    func removeAll() {
        if recorder.isRecording { recorder.stop() }
        current = nil
        installer.removeAll()
        test = .idle
    }
}
#endif
