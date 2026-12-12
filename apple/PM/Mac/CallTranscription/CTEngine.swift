#if os(macOS)
import Foundation

/// A stretch of speech with its text, in seconds from the start of the recording.
nonisolated struct CTSegment: Equatable, Sendable {
    var start: Double
    var end: Double
    var text: String
}

/// A stretch of one voice, from diarization. `speaker` counts from 0.
nonisolated struct CTSpeakerTurn: Equatable, Sendable {
    var start: Double
    var end: Double
    var speaker: Int
}

/// Reads what the sherpa-onnx tools print.
nonisolated enum CTOutput {
    /// `sherpa-onnx-vad-with-offline-asr` prints one line per utterance: `0.102 -- 5.548: Thanks for joining.`
    static func segments(_ output: String) -> [CTSegment] {
        output.split(whereSeparator: \.isNewline).compactMap { line in
            guard let match = line.wholeMatch(of: /\s*(\d+(?:\.\d+)?) -- (\d+(?:\.\d+)?):\s?(.*)/),
                  let start = Double(match.1), let end = Double(match.2) else { return nil }
            let text = String(match.3).trimmingCharacters(in: .whitespaces)
            return text.isEmpty ? nil : CTSegment(start: start, end: end, text: text)
        }
    }

    /// `sherpa-onnx-offline-speaker-diarization` prints one line per turn: `0.031 -- 5.583 speaker_00`
    static func turns(_ output: String) -> [CTSpeakerTurn] {
        output.split(whereSeparator: \.isNewline).compactMap { line in
            guard let match = line.wholeMatch(of: /\s*(\d+(?:\.\d+)?) -- (\d+(?:\.\d+)?) speaker_(\d+)\s*/),
                  let start = Double(match.1), let end = Double(match.2), let speaker = Int(match.3) else { return nil }
            return CTSpeakerTurn(start: start, end: end, speaker: speaker)
        }
    }
}

/// Runs the installed sherpa-onnx tools as low-priority subprocesses, using at most half the Mac's cores.
nonisolated struct CTEngine: Sendable {
    var paths: CTPaths
    var model: CTSpeechModel

    static var threads: Int { max(1, min(4, ProcessInfo.processInfo.activeProcessorCount / 2)) }

    private var bin: URL { paths.folder(CTCatalog.engine).appending(path: "bin") }

    /// Speech to text, one segment per utterance (found by the voice-activity model).
    func transcribe(_ wav: URL) async throws -> [CTSegment] {
        let arguments = ["--print-args=false", "--num-threads=\(Self.threads)",
                         "--silero-vad-model=\(paths.folder(CTCatalog.engine).appending(path: "silero_vad.onnx").path)"]
            + model.arguments(in: paths.folder(model.component)) + [wav.path]
        let output = try await Self.run(bin.appending(path: "sherpa-onnx-vad-with-offline-asr"), arguments)
        return CTOutput.segments(output)
    }

    /// Who spoke when. `threshold` is how alike two voices must be to count as one person (lower splits more readily).
    func diarize(_ wav: URL, threshold: Double = 0.7) async throws -> [CTSpeakerTurn] {
        let models = paths.folder(CTCatalog.speakers)
        let arguments = ["--print-args=false", "--clustering.cluster-threshold=\(threshold)",
                         "--segmentation.num-threads=\(Self.threads)", "--embedding.num-threads=\(Self.threads)",
                         "--segmentation.pyannote-model=\(models.appending(path: "segmentation.onnx").path)",
                         "--embedding.model=\(models.appending(path: "embedding.onnx").path)", wav.path]
        let output = try await Self.run(bin.appending(path: "sherpa-onnx-offline-speaker-diarization"), arguments)
        return CTOutput.turns(output)
    }

    struct Failure: LocalizedError {
        var tool: String
        var status: Int32
        var output: String
        var errorDescription: String? {
            let last = output.split(whereSeparator: \.isNewline).last.map(String.init) ?? ""
            return "\(tool) stopped with status \(status). \(last)"
        }
    }

    struct TimedOut: LocalizedError {
        var tool: String
        var errorDescription: String? { "\(tool) did not finish in time and was stopped." }
    }

    /// Set from the watchdog, read when the tool ends.
    private final class Flag: @unchecked Sendable {
        private let lock = NSLock()
        private var on = false
        var value: Bool { lock.withLock { on } }
        func set() { lock.withLock { on = true } }
    }

    /// How long one tool may run: a minute and a half of audio takes seconds, so a tool still going after this is stuck, and stuck
    /// would block every transcription behind it.
    static let timeout = Duration.seconds(900)

    /// Runs a tool at background priority and returns everything it printed (both streams; the tools mix them). A tool that runs past
    /// `timeout` is stopped (then killed, if it ignores that) and throws `TimedOut`.
    static func run(_ tool: URL, _ arguments: [String], timeout: Duration = timeout) async throws -> String {
        let process = Process()
        process.executableURL = tool
        process.arguments = arguments
        process.qualityOfService = .utility
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        process.standardInput = FileHandle.nullDevice
        let reader = Task.detached { (try? pipe.fileHandleForReading.readToEnd()) ?? Data() }
        let timedOut = Flag()
        let watchdog = Task.detached {
            try await Task.sleep(for: timeout)
            timedOut.set()
            process.terminate()
            try await Task.sleep(for: .seconds(5))
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        }
        defer { watchdog.cancel() }
        let status: Int32 = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                process.terminationHandler = { continuation.resume(returning: $0.terminationStatus) }
                do {
                    try process.run()
                    setpriority(PRIO_PROCESS, id_t(process.processIdentifier), 10)
                } catch {
                    process.terminationHandler = nil
                    try? pipe.fileHandleForWriting.close()
                    continuation.resume(throwing: error)
                }
            }
        } onCancel: {
            process.terminate()
        }
        let output = String(decoding: await reader.value, as: UTF8.self)
        try Task.checkCancellation()
        if timedOut.value { throw TimedOut(tool: tool.lastPathComponent) }
        guard status == 0 else { throw Failure(tool: tool.lastPathComponent, status: status, output: output) }
        return output
    }
}
#endif
