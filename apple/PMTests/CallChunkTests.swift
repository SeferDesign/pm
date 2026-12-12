#if os(macOS)
import AVFoundation
import Foundation
import Testing
@testable import PM

struct CallChunkTests {
    private func turn(_ start: Double, _ end: Double, _ speaker: Int) -> CTSpeakerTurn { CTSpeakerTurn(start: start, end: end, speaker: speaker) }

    /// Samples of Speaker 1 and 2 sit in front of the chunk (which starts at 20 s). The diarizer's own labels are arbitrary.
    @Test func chunkVoicesKeepTheirNumbersAndNewOnesGetTheNext() {
        let references = [CTTranscript.Reference(speaker: 1, start: 0, end: 8), CTTranscript.Reference(speaker: 2, start: 9.5, end: 17)]
        let raw = [turn(0, 8, 4), turn(9.5, 17, 0), turn(20, 30, 0), turn(31, 40, 7), turn(41, 50, 4), turn(52, 55, 7)]
        let mapped = CTTranscript.mapChunk(turns: raw, references: references, chunkStart: 20, known: 2)
        #expect(mapped == [turn(0, 10, 2), turn(11, 20, 3), turn(21, 30, 1), turn(32, 35, 3)])
    }

    @Test func theFirstChunkNumbersVoicesInOrder() {
        let mapped = CTTranscript.mapChunk(turns: [turn(5, 9, 3), turn(1, 4, 1), turn(10, 12, 3)], references: [], chunkStart: 0, known: 0)
        #expect(mapped.map(\.speaker) == [1, 2, 2])
    }

    @Test func aSampleIsTheLongestTurnUpToTenSeconds() {
        let turns = [turn(0, 3, 1), turn(10, 30, 1), turn(5, 6, 2)]
        let sample = CTTranscript.sample(for: 1, in: turns)!
        #expect(sample.start > 10 && sample.start < 10.5)
        #expect(abs(sample.end - sample.start - 10) < 0.001)
        #expect(CTTranscript.sample(for: 2, in: turns)?.end == 6)
        #expect(CTTranscript.sample(for: 3, in: turns) == nil)
    }

    @Test func linesJoinAcrossChunks() {
        let earlier = [CTTranscript.Line(speaker: .other(1), start: 290, end: 299.5, text: "So the plan")]
        let joined = CTTranscript.appending([CTTranscript.Line(speaker: .other(1), start: 300.2, end: 303, text: "is Monday.")], to: earlier)
        #expect(joined == [CTTranscript.Line(speaker: .other(1), start: 290, end: 303, text: "So the plan is Monday.")])
    }

    // MARK: Filling the note in

    private let header = "# Call, 11 Dec 2026\n\n*Recording since 10:02 · the transcript so far, added every few minutes*\n\n"

    private func render(_ lines: [String]) -> ([String: String]) -> String {
        { renames in CTTranscript.renaming(self.header + lines.map { $0 + "\n\n" }.joined(), renames) }
    }

    @Test func anUntouchedNoteIsRewritten() {
        let written = render(["**You** (10:02): Hi."])([:])
        let result = CTTranscript.reconcile(current: written, written: written, renames: [:], you: "You", render: render(["**You** (10:02): Hi.", "**Speaker 1** (10:03): Hello."]))
        #expect(result.content.hasSuffix("**Speaker 1** (10:03): Hello.\n\n"))
    }

    @Test func textTypedAfterTheTranscriptStaysAfterIt() {
        let written = render(["**You** (10:02): Hi."])([:])
        let result = CTTranscript.reconcile(current: written + "My notes", written: written, renames: [:], you: "You",
                                            render: render(["**You** (10:02): Hi.", "**Speaker 1** (10:03): Hello."]))
        #expect(result.content.hasSuffix("**Speaker 1** (10:03): Hello.\n\nMy notes"))
    }

    @Test func aSpeakerRenamedMidCallStaysRenamed() {
        let written = render(["**Speaker 1** (10:02): Hi.", "**Speaker 2** (10:03): Hey."])([:])
        let current = written.replacingOccurrences(of: "**Speaker 2** (", with: "**Dana** (")
        let next = render(["**Speaker 1** (10:02): Hi.", "**Speaker 2** (10:03): Hey.", "**Speaker 2** (10:07): Later."])
        let result = CTTranscript.reconcile(current: current, written: written, renames: [:], you: "You", render: next)
        #expect(result.renames == ["Speaker 2": "Dana"])
        #expect(result.content.contains("**Dana** (10:07): Later."))
        #expect(!result.content.contains("Speaker 2"))
        // A second rename of the same person replaces the first.
        let again = result.content.replacingOccurrences(of: "**Dana** (", with: "**Dana Lee** (")
        #expect(CTTranscript.reconcile(current: again, written: result.content, renames: result.renames, you: "You", render: next).renames == ["Speaker 2": "Dana Lee"])
    }

    @Test func textTypedAboveTheTranscriptStaysAbove() {
        let written = render(["**You** (10:02): Hi."])([:])
        let current = written.replacingOccurrences(of: "# Call, 11 Dec 2026\n", with: "# Call, 11 Dec 2026\n\nAgenda: pricing\n")
        let result = CTTranscript.reconcile(current: current, written: written, renames: [:], you: "You", render: render(["**You** (10:02): Hi.", "**Speaker 1** (10:03): Hello."]))
        #expect(result.content.contains("Agenda: pricing"))
        #expect(result.content.hasSuffix("**Speaker 1** (10:03): Hello.\n\n"))
    }

    @Test func aTranscriptEditedInPlaceOnlyGainsTheNewLines() {
        let written = render(["**You** (10:02): Hi."])([:])
        let current = written.replacingOccurrences(of: "Hi.", with: "Hi there (fixed).")
        let result = CTTranscript.reconcile(current: current, written: written, renames: [:], you: "You", render: render(["**You** (10:02): Hi.", "**Speaker 1** (10:03): Hello."]))
        #expect(result.content.contains("Hi there (fixed)."))
        #expect(!result.content.contains("**You** (10:02): Hi.\n"))
        #expect(result.content.hasSuffix("**Speaker 1** (10:03): Hello.\n"))
    }

    // MARK: Files

    private func folder() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "pm-ct-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    @Test func stitchesSamplesInFrontOfAChunk() throws {
        let dir = try folder()
        defer { try? FileManager.default.removeItem(at: dir) }
        let one = dir.appending(path: "one.wav"), chunk = dir.appending(path: "chunk.wav"), out = dir.appending(path: "out.wav")
        try CTAudio.write([Float](repeating: 0.5, count: 32_000), to: one)
        try CTAudio.write([Float](repeating: 0.25, count: 16_000), to: chunk)
        let layout = try CTAudio.stitch(references: [(1, one)], chunk: chunk, into: out)
        #expect(layout.references == [CTTranscript.Reference(speaker: 1, start: 0, end: 2)])
        #expect(layout.chunkStart == 5)
        #expect(abs(CTAudio.duration(out) - 6) < 0.01)
        let cut = try CTAudio.read(out, from: 5.2, to: 5.3)
        #expect(cut.count == 1_600)
        #expect(abs(cut[0] - 0.25) < 0.001)
        // No samples yet: just the chunk.
        #expect(try CTAudio.stitch(references: [], chunk: chunk, into: out).chunkStart == 0)
    }

    @Test func theWriterSplitsIntoChunksThatAddUp() throws {
        let dir = try folder()
        defer { try? FileManager.default.removeItem(at: dir) }
        let start = mach_absolute_time()
        let writer = try CTTrackWriter(url: dir.appending(path: "call-000.wav"), startHostTime: start)
        let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1)!
        func second() -> AVAudioPCMBuffer {
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16_000)!
            buffer.frameLength = 16_000
            return buffer
        }
        func host(_ seconds: Double) -> UInt64 { start + AudioConvertNanosToHostTime(UInt64(seconds * 1_000_000_000)) }
        writer.append(second(), hostTime: host(0))
        writer.append(second(), hostTime: host(1))
        let closed = try writer.rotate(to: dir.appending(path: "call-001.wav"))
        #expect(closed.url.lastPathComponent == "call-000.wav")
        #expect(closed.start == 0)
        #expect(abs(writer.currentStart - 2) < 0.01)
        writer.append(second(), hostTime: host(2))
        writer.finish(at: 3)
        #expect(abs(CTAudio.duration(dir.appending(path: "call-000.wav")) - 2) < 0.01)
        #expect(abs(CTAudio.duration(dir.appending(path: "call-001.wav")) - 1) < 0.01)
    }

    @Test func aJobCutOffByAQuitIsRecovered() throws {
        let dir = try folder()
        defer { try? FileManager.default.removeItem(at: dir) }
        try CTAudio.write([Float](repeating: 0, count: 16_000 * 300), to: dir.appending(path: "call-000.wav"))
        try CTAudio.write([Float](repeating: 0, count: 16_000), to: dir.appending(path: "call-001.wav"))
        var job = CTJob(id: "meeting-1", title: "Call", started: Date(timeIntervalSince1970: 1_796_983_320), modelID: "m", summarize: false)
        job.chunks = [CTJob.Chunk(index: 0, mic: "mic-000.wav", call: "call-000.wav", micStart: 0, callStart: 0, done: true)]
        let recovered = CallTranscription.recover(job, in: dir)
        #expect(recovered.stage == .processing)
        #expect(recovered.ended != nil)
        #expect(recovered.chunks.map(\.call) == ["call-000.wav", "call-001.wav"])
        #expect(abs(recovered.chunks[1].callStart - 300) < 0.01)

        // A recording from before chunking is one chunk.
        let old = try folder()
        defer { try? FileManager.default.removeItem(at: old) }
        try CTAudio.write([0], to: old.appending(path: "call.wav"))
        var before = job
        before.chunks = []
        before.stage = .processing
        #expect(CallTranscription.recover(before, in: old).chunks.map(\.call) == ["call.wav"])
    }
}

@MainActor
struct CallMeetingDeleteTests {
    private func scratch() -> CTPaths {
        CTPaths(root: FileManager.default.temporaryDirectory.appending(path: "pm-ct-\(UUID().uuidString)", directoryHint: .isDirectory))
    }

    private func model(_ paths: CTPaths) -> CallTranscription {
        CallTranscription(installer: CTInstaller(paths: paths, fetcher: NoFetch()))
    }

    private struct NoFetch: CTFetching {
        func fetch(_ url: URL, into file: URL, progress: @escaping @Sendable (Int64) -> Void) async throws {}
    }

    /// A meeting with a transcript (note 10), notes (note 11), audio on disk and a chunk queued.
    private func meeting(_ model: CallTranscription, _ paths: CTPaths, stage: CTJob.Stage = .processing) throws -> (CTJob, URL) {
        var job = CTJob(id: "meeting-1", title: "Call", started: Date(timeIntervalSince1970: 1_796_983_320), modelID: "m", summarize: false,
                        noteID: 10, stage: stage)
        job.notesID = 11
        let folder = paths.recordings.appending(path: job.id, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("audio".utf8).write(to: folder.appending(path: "call-000.wav"))
        model.save(job)
        model.queue = [.chunk(job.id, 0), .finish(job.id)]
        model.progress[job.id] = (0.5, "Transcribing…")
        return (job, folder)
    }

    @Test func deletingTheTranscriptEndsTheMeetingAndItsAudio() throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let model = model(paths)
        let (job, folder) = try meeting(model, paths)
        #expect(model.warning(forTranscript: 10)?.contains("still being transcribed") == true)
        model.noteDeleted(10)
        #expect(model.jobs[job.id] == nil)
        #expect(model.queue.isEmpty)
        #expect(model.progress[job.id] == nil)
        #expect(!FileManager.default.fileExists(atPath: folder.path))
        #expect(model.warning(forTranscript: 10) == nil)
        // Nothing the pipeline does afterwards brings it back.
        model.save(job)
        model.enqueue(.chunk(job.id, 1))
        #expect(model.jobs[job.id] == nil)
        #expect(model.queue.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: folder.path))
    }

    @Test func deletingTheNotesLeavesTheMeetingRunning() throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let model = model(paths)
        let (job, folder) = try meeting(model, paths)
        model.noteDeleted(11)
        #expect(model.jobs[job.id]?.notesID == nil)
        #expect(model.jobs[job.id]?.noteID == 10)
        #expect(model.queue.count == 2)
        #expect(CTJob.read(folder)?.notesID == nil)
        #expect(FileManager.default.fileExists(atPath: folder.appending(path: "call-000.wav").path))
        // Some other note being deleted changes nothing.
        model.noteDeleted(99)
        #expect(model.jobs[job.id] != nil)
    }

    @Test func deletingBothLeavesNothing() throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let model = model(paths)
        let (job, folder) = try meeting(model, paths)
        for id in CTMeeting.deletion(.both, notes: 11, transcript: 10, viewing: 11).ids { model.noteDeleted(id) }
        #expect(model.jobs[job.id] == nil)
        #expect(!FileManager.default.fileExists(atPath: folder.path))
    }

    @Test func aFinishedMeetingHasNothingToWarnAbout() throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let model = model(paths)
        _ = try meeting(model, paths, stage: .done)
        #expect(model.warning(forTranscript: 10) == nil)
        let recording = try meeting(model, paths, stage: .recording)
        _ = recording
        #expect(model.warning(forTranscript: 10)?.contains("still recording") == true)
    }

    private func write(_ job: CTJob, in paths: CTPaths) throws -> URL {
        let folder = paths.recordings.appending(path: job.id, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("audio".utf8).write(to: folder.appending(path: "call-000.wav"))
        job.write(to: folder)
        return folder
    }

    @Test func audioThatHasServedItsPurposeIsDeleted() throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let model = model(paths)
        let day = 86_400.0
        let now = Date()
        func job(_ id: String, _ stage: CTJob.Stage, finished days: Double?) -> CTJob {
            var job = CTJob(id: id, title: "Call", started: now.addingTimeInterval(-30 * day), modelID: "m", summarize: false, stage: stage)
            job.finished = days.map { now.addingTimeInterval(-$0 * day) }
            return job
        }
        let doneNew = try write(job("done-new", .done, finished: 0.5), in: paths)
        let doneOld = try write(job("done-old", .done, finished: 10), in: paths)
        let failedNew = try write(job("failed-new", .failed, finished: 3), in: paths)
        let failedOld = try write(job("failed-old", .failed, finished: 8), in: paths)
        let working = try write(job("working", .processing, finished: nil), in: paths)
        let orphan = paths.recordings.appending(path: "no-job", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: orphan, withIntermediateDirectories: true)
        let test = paths.recordings.appending(path: "test-1", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: test, withIntermediateDirectories: true)

        // Keep nothing (the default): a finished meeting's audio is already gone, and anything left is cleared at once.
        model.keepDays = 0
        model.cleanRecordings(now: now)
        #expect(!FileManager.default.fileExists(atPath: doneNew.path))
        #expect(!FileManager.default.fileExists(atPath: doneOld.path))
        // A failed one is kept a week for recovery, then deleted. A meeting being processed is never touched.
        #expect(FileManager.default.fileExists(atPath: failedNew.path))
        #expect(!FileManager.default.fileExists(atPath: failedOld.path))
        #expect(FileManager.default.fileExists(atPath: working.path))
        // Folders that are not meetings are given an hour (here they are brand new), then cleared.
        #expect(FileManager.default.fileExists(atPath: orphan.path))
        model.cleanRecordings(now: Date().addingTimeInterval(7_200))
        #expect(!FileManager.default.fileExists(atPath: orphan.path))
        #expect(!FileManager.default.fileExists(atPath: test.path))

        // Keep for 7 days: only what is older goes.
        let keepNew = try write(job("keep-new", .done, finished: 3), in: paths)
        let keepOld = try write(job("keep-old", .done, finished: 9), in: paths)
        model.keepDays = 7
        model.cleanRecordings(now: now)
        #expect(FileManager.default.fileExists(atPath: keepNew.path))
        #expect(!FileManager.default.fileExists(atPath: keepOld.path))
    }

    @Test func aTranscribedChunksAudioGoesButTheJobKeepsTheTiming() throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let model = model(paths)
        var job = CTJob(id: "meeting-2", title: "Call", started: Date(timeIntervalSince1970: 1_796_983_320), modelID: "m", summarize: false, stage: .recording)
        job.chunks = [CTJob.Chunk(index: 0, mic: "mic-000.wav", call: "call-000.wav", micStart: 0, callStart: 0, callEnd: 93.5, done: true)]
        let folder = try write(job, in: paths)
        try Data("audio".utf8).write(to: folder.appending(path: "mic-000.wav"))
        model.removeAudio(of: job.chunks[0], in: job)
        #expect(!FileManager.default.fileExists(atPath: folder.appending(path: "call-000.wav").path))
        #expect(!FileManager.default.fileExists(atPath: folder.appending(path: "mic-000.wav").path))

        // The quit comes while chunk 1 is still being recorded: its start is where chunk 0 ended, though chunk 0's file is gone.
        try CTAudio.write([Float](repeating: 0, count: 16_000), to: folder.appending(path: "call-001.wav"))
        let recovered = CallTranscription.recover(job, in: folder)
        #expect(recovered.chunks.map(\.index) == [0, 1])
        #expect(recovered.chunks[1].callStart == 93.5)
    }

    @Test func eachChoiceDeletesWhatItSays() {
        // Viewing the notes (11) of a meeting whose transcript is 10.
        let notes = CTMeeting.deletion(.notes, notes: 11, transcript: 10, viewing: 11)
        #expect(notes.ids == [11] && notes.open == 10)
        let transcript = CTMeeting.deletion(.transcript, notes: 11, transcript: 10, viewing: 11)
        #expect(transcript.ids == [10] && transcript.open == nil)
        let both = CTMeeting.deletion(.both, notes: 11, transcript: 10, viewing: 11)
        #expect(both.ids == [10, 11] && both.open == nil)
        // Viewing the transcript.
        #expect(CTMeeting.deletion(.transcript, notes: 11, transcript: 10, viewing: 10).open == 11)
        #expect(CTMeeting.deletion(.notes, notes: 11, transcript: 10, viewing: 10).open == nil)
    }
}
#endif
