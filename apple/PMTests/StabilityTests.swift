import Foundation
import Testing
@testable import PM

/// What keeps a recording and a note from being lost: a crashed recording is recoverable, a job file is always readable, a note you typed
/// survives pm being unreachable.
struct NoteDraftTests {
    private func scratch() -> URL {
        FileManager.default.temporaryDirectory.appending(path: "pm-drafts-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    @Test func aDraftComesBackAndIsClearedOnceSaved() {
        let folder = scratch()
        defer { try? FileManager.default.removeItem(at: folder) }
        #expect(NoteDrafts.load(7, in: folder) == nil)
        NoteDrafts.store(id: 7, text: "# Plan\n\nunsaved words", baseVersion: 4, in: folder)
        NoteDrafts.store(id: 8, text: "another note", baseVersion: 1, in: folder)
        let draft = NoteDrafts.load(7, in: folder)
        #expect(draft?.text == "# Plan\n\nunsaved words")
        #expect(draft?.baseVersion == 4)
        // The newest text wins, and each note has its own.
        NoteDrafts.store(id: 7, text: "newer", baseVersion: 4, in: folder)
        #expect(NoteDrafts.load(7, in: folder)?.text == "newer")
        #expect(NoteDrafts.load(8, in: folder)?.text == "another note")
        NoteDrafts.clear(7, in: folder)
        #expect(NoteDrafts.load(7, in: folder) == nil)
        #expect(NoteDrafts.load(8, in: folder) != nil)
    }

    @Test func aDamagedDraftIsIgnoredNotFatal() throws {
        let folder = scratch()
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("{not json".utf8).write(to: NoteDrafts.file(3, in: folder))
        #expect(NoteDrafts.load(3, in: folder) == nil)
    }

    @Test func savesAreRetriedWithGrowingGaps() {
        #expect((0..<7).map { NoteDrafts.retryDelay($0) } == [5, 10, 20, 40, 60, 60, 60])
    }
}

#if os(macOS)
import AVFoundation

struct WavRepairTests {
    private func scratch() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "pm-wav-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    /// What a file looks like after its writer was killed: all the samples, but the sizes in the header still zero (checked against a
    /// real `kill -9` of an `AVAudioFile` writer, which leaves exactly this).
    private func crashed(_ url: URL, seconds: Int, extraBytes: Int = 0) throws {
        try CTAudio.write((0..<(16_000 * seconds)).map { sin(Float($0) * 0.05) * 0.3 }, to: url)
        var data = try Data(contentsOf: url)
        let marker = try #require(data.range(of: Data("data".utf8)))
        data.replaceSubrange(marker.upperBound..<(marker.upperBound + 4), with: Data(repeating: 0, count: 4))
        data.replaceSubrange(4..<8, with: Data(repeating: 0, count: 4))
        data.append(Data(repeating: 1, count: extraBytes))
        try data.write(to: url)
    }

    @Test func aCrashedRecordingIsReadableAgain() throws {
        let dir = try scratch()
        defer { try? FileManager.default.removeItem(at: dir) }
        let url = dir.appending(path: "call-003.wav")
        try crashed(url, seconds: 12)
        #expect(CTAudio.duration(url) == 0)
        #expect(CTAudio.repair(url))
        #expect(abs(CTAudio.duration(url) - 12) < 0.01)
        let samples = try CTAudio.read(url, from: 11, to: 12)
        #expect(samples.count == 16_000)
        #expect(samples.contains { abs($0) > 0.1 })
        // Done once: a repaired file is a closed file.
        #expect(!CTAudio.repair(url))
    }

    @Test func aHalfWrittenSampleIsDroppedNotKept() throws {
        let dir = try scratch()
        defer { try? FileManager.default.removeItem(at: dir) }
        let url = dir.appending(path: "mic-001.wav")
        try crashed(url, seconds: 3, extraBytes: 1)
        #expect(CTAudio.repair(url))
        #expect(abs(CTAudio.duration(url) - 3) < 0.01)
    }

    @Test func aGoodFileAndNonWavFilesAreLeftAlone() throws {
        let dir = try scratch()
        defer { try? FileManager.default.removeItem(at: dir) }
        let good = dir.appending(path: "good.wav")
        try CTAudio.write([Float](repeating: 0.2, count: 16_000), to: good)
        let before = try Data(contentsOf: good)
        #expect(!CTAudio.repair(good))
        #expect(try Data(contentsOf: good) == before)
        let text = dir.appending(path: "not-audio.wav")
        try Data("audio".utf8).write(to: text)
        #expect(!CTAudio.repair(text))
        #expect(!CTAudio.repair(dir.appending(path: "missing.wav")))
        let empty = dir.appending(path: "empty.wav")
        try crashed(empty, seconds: 0)
        #expect(!CTAudio.repair(empty))
    }

    @Test func recoveryRepairsTheChunkThatWasOpen() throws {
        let dir = try scratch()
        defer { try? FileManager.default.removeItem(at: dir) }
        try CTAudio.write([Float](repeating: 0.1, count: 16_000 * 100), to: dir.appending(path: "call-000.wav"))
        try CTAudio.write([Float](repeating: 0.1, count: 16_000 * 100), to: dir.appending(path: "mic-000.wav"))
        try crashed(dir.appending(path: "call-001.wav"), seconds: 40)
        try crashed(dir.appending(path: "mic-001.wav"), seconds: 40)
        var job = CTJob(id: "meeting-1", title: "Call", started: Date(timeIntervalSince1970: 1_796_983_320), modelID: "m", summarize: false)
        job.chunks = [CTJob.Chunk(index: 0, mic: "mic-000.wav", call: "call-000.wav", micStart: 0, callStart: 0, callEnd: 100, done: true)]
        let recovered = CallTranscription.recover(job, in: dir)
        #expect(recovered.chunks.map(\.call) == ["call-000.wav", "call-001.wav"])
        #expect(abs(CTAudio.duration(dir.appending(path: "call-001.wav")) - 40) < 0.01)
        #expect(abs(CTAudio.duration(dir.appending(path: "mic-001.wav")) - 40) < 0.01)
    }
}

struct JobFileTests {
    private func decode(_ json: String) -> CTJob? {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(CTJob.self, from: Data(json.utf8))
    }

    @Test func aJobFromAnyVersionStillReads() throws {
        // Only the id and the start are needed: a field added (or missing) in another version never makes a recording unreadable.
        let bare = try #require(decode(#"{"id":"meeting-1","started":"2026-12-11T10:00:00Z"}"#))
        #expect(bare.id == "meeting-1")
        #expect(bare.title == "Meeting")
        #expect(bare.chunks.isEmpty && bare.lines.isEmpty && bare.renames.isEmpty)
        #expect(bare.stage == .processing)

        let old = try #require(decode("""
        {"id":"meeting-2","title":"Call","started":"2026-12-11T10:00:00Z","modelID":"m","summarize":true,"noteID":4,"stage":"recording",
         "chunks":[{"index":0,"mic":"mic-000.wav","call":"call-000.wav","micStart":0,"callStart":0}],"somethingNew":{"a":1}}
        """))
        #expect(old.noteID == 4 && old.stage == .recording && old.summarize)
        #expect(old.chunks.first?.done == false)
        #expect(old.chunks.first?.callEnd == nil)
        // A field of the wrong type is dropped, not fatal.
        let odd = try #require(decode(#"{"id":"meeting-3","started":"2026-12-11T10:00:00Z","noteID":"four","chunks":"none"}"#))
        #expect(odd.noteID == nil && odd.chunks.isEmpty)
        // Without an id there is nothing to resume.
        #expect(decode(#"{"title":"x"}"#) == nil)
    }

    @Test func aJobSurvivesWritingAndReading() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "pm-job-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        var job = CTJob(id: "meeting-9", title: "Call", started: Date(timeIntervalSince1970: 1_796_983_320), modelID: "m", summarize: false, noteID: 3)
        job.chunks = [CTJob.Chunk(index: 0, mic: "mic-000.wav", call: "call-000.wav", micStart: 0, callStart: 0, callEnd: 90, done: true)]
        job.placed = false
        job.retryable = true
        job.renames = ["Speaker 2": "Dana"]
        job.write(to: dir)
        #expect(CTJob.read(dir) == job)
    }
}

struct RetryTests {
    @Test func onlyTroubleThatMayPassIsRetried() {
        #expect(CallTranscription.isRetryable(URLError(.notConnectedToInternet)))
        #expect(CallTranscription.isRetryable(URLError(.timedOut)))
        #expect(CallTranscription.isRetryable(APIError.offline("http://localhost:3000")))
        #expect(CallTranscription.isRetryable(APIError.unauthorized))
        #expect(CallTranscription.isRetryable(APIError.server(503, "Bad gateway")))
        #expect(CallTranscription.isRetryable(APIError.server(429, "Slow down")))
        // A note that is gone, a conflict or a refusal would fail the same way again.
        #expect(!CallTranscription.isRetryable(APIError.server(404, "No such note")))
        #expect(!CallTranscription.isRetryable(APIError.server(409, "Changed")))
        #expect(!CallTranscription.isRetryable(APIError.server(400, "Bad request")))
        #expect(!CallTranscription.isRetryable(CTCaptureError("The speech model is not installed")))
    }

    @Test func waitsGrowThenLevelOffAndCoverAboutHalfAnHour() {
        #expect((1...7).map { CallTranscription.backoff($0) } == [5, 10, 20, 40, 60, 60, 60])
        let total = (1...CallTranscription.maxRetries).reduce(0.0) { $0 + CallTranscription.backoff($1) }
        #expect(total >= 25 * 60 && total <= 40 * 60)
    }
}

struct EngineTimeoutTests {
    @Test func aStuckToolIsStoppedAndSaysSo() async throws {
        let started = Date()
        await #expect(throws: CTEngine.TimedOut.self) {
            _ = try await CTEngine.run(URL(fileURLWithPath: "/bin/sleep"), ["600"], timeout: .milliseconds(400))
        }
        // Far short of the tool's own 600 s; the bound is loose because a loaded CI runner can stall the whole test run for half a minute.
        #expect(Date().timeIntervalSince(started) < 120)
    }

    @Test func aToolThatFinishesIsUnaffected() async throws {
        let output = try await CTEngine.run(URL(fileURLWithPath: "/bin/echo"), ["hello"], timeout: .seconds(30))
        #expect(output.trimmingCharacters(in: .whitespacesAndNewlines) == "hello")
        await #expect(throws: CTEngine.Failure.self) {
            _ = try await CTEngine.run(URL(fileURLWithPath: "/usr/bin/false"), [], timeout: .seconds(30))
        }
    }
}

struct WriterStabilityTests {
    private func folder() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "pm-writer-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    private func host(_ start: UInt64, _ seconds: Double) -> UInt64 { start + AudioConvertNanosToHostTime(UInt64(seconds * 1_000_000_000)) }

    private func buffer(_ format: AVAudioFormat, frames: Int) -> AVAudioPCMBuffer {
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames))!
        buffer.frameLength = AVAudioFrameCount(frames)
        for channel in 0..<Int(format.channelCount) {
            let data = buffer.floatChannelData![channel]
            for index in 0..<frames { data[index] = sin(Float(index) * 0.05) * 0.2 }
        }
        return buffer
    }

    @Test func ifOneTrackCannotRotateNeitherDoes() throws {
        let dir = try folder()
        defer { try? FileManager.default.removeItem(at: dir) }
        let start = mach_absolute_time()
        let mic = try CTTrackWriter(url: dir.appending(path: "mic-000.wav"), startHostTime: start)
        let call = try CTTrackWriter(url: dir.appending(path: "call-000.wav"), startHostTime: start)
        let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1)!
        mic.append(buffer(format, frames: 16_000), hostTime: host(start, 0))
        call.append(buffer(format, frames: 16_000), hostTime: host(start, 0))

        // The call's next file cannot be made (its folder is gone): the mic's is made, then thrown away.
        let missing = dir.appending(path: "gone", directoryHint: .isDirectory).appending(path: "call-001.wav")
        #expect(throws: (any Error).self) {
            _ = try CTTrackWriter.rotate(mic, to: dir.appending(path: "mic-001.wav"), call, to: missing)
        }
        #expect(mic.url.lastPathComponent == "mic-000.wav")
        #expect(call.url.lastPathComponent == "call-000.wav")
        #expect(!FileManager.default.fileExists(atPath: dir.appending(path: "mic-001.wav").path))
        #expect(mic.currentStart == 0 && call.currentStart == 0)

        // Both still write to their first chunk, and the next try works.
        mic.append(buffer(format, frames: 16_000), hostTime: host(start, 1))
        call.append(buffer(format, frames: 16_000), hostTime: host(start, 1))
        let closed = try CTTrackWriter.rotate(mic, to: dir.appending(path: "mic-001.wav"), call, to: dir.appending(path: "call-001.wav"))
        #expect(closed.first.url.lastPathComponent == "mic-000.wav" && closed.second.url.lastPathComponent == "call-000.wav")
        #expect(abs(mic.currentStart - 2) < 0.01 && abs(call.currentStart - 2) < 0.01)
        mic.finish(at: 2)
        call.finish(at: 2)
        #expect(abs(CTAudio.duration(dir.appending(path: "mic-000.wav")) - 2) < 0.01)
        #expect(mic.problem == nil && call.problem == nil)
    }

    @Test func aWorkingSourceIsHeardFromAndASilentOneIsNoticed() throws {
        let dir = try folder()
        defer { try? FileManager.default.removeItem(at: dir) }
        let start = mach_absolute_time()
        let writer = try CTTrackWriter(url: dir.appending(path: "mic-000.wav"), startHostTime: start)
        let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1)!
        writer.append(buffer(format, frames: 1_600), hostTime: start)
        #expect(writer.secondsSinceAudio() < 1)
        // Twelve seconds on with nothing more arriving.
        #expect(writer.secondsSinceAudio(now: host(mach_absolute_time(), 12)) > CTRecorder.micSilenceLimit)
        // Paused time is not silence: resuming starts the count again.
        writer.pause(at: mach_absolute_time())
        writer.resume(at: mach_absolute_time())
        #expect(writer.secondsSinceAudio() < 1)
        writer.finish(at: 1)
    }

    /// Fifteen minutes of a call as 48 kHz stereo in 85 ms buffers (the tap's shape), at full speed, cut into chunks the way the
    /// recorder does it: every chunk is readable and the chunks add up to the whole, with no audio lost or doubled at the joins.
    @Test func aLongRecordingChunksWithoutLosingTime() throws {
        let dir = try folder()
        defer { try? FileManager.default.removeItem(at: dir) }
        let start = mach_absolute_time()
        let writer = try CTTrackWriter(url: dir.appending(path: "call-000.wav"), startHostTime: start)
        let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 2)!
        let frames = 4_096
        let seconds = 15.0 * 60
        let step = Double(frames) / 48_000
        var closed: [(url: URL, start: Double)] = []
        var index = 0, next = 90.0, time = 0.0
        while time < seconds {
            writer.append(buffer(format, frames: frames), hostTime: host(start, time))
            time += step
            if time >= next {
                index += 1
                closed.append(try writer.rotate(to: dir.appending(path: String(format: "call-%03d.wav", index))))
                next = time + 90
            }
        }
        writer.finish(at: time)
        closed.append((dir.appending(path: String(format: "call-%03d.wav", index)), writer.currentStart))
        let lengths = closed.map { CTAudio.duration($0.url) }
        #expect(lengths.allSatisfy { $0 > 80 || $0 == lengths.last })
        #expect(abs(lengths.reduce(0, +) - time) < 0.5)
        // Each chunk starts where the one before ended.
        var expected = 0.0
        for (chunk, length) in zip(closed, lengths) {
            #expect(abs(chunk.start - expected) < 0.2)
            expected += length
        }
    }
}

@MainActor
struct UnreadableJobTests {
    private struct NoFetch: CTFetching {
        func fetch(_ url: URL, into file: URL, progress: @escaping @Sendable (Int64) -> Void) async throws {}
    }

    @Test func aRecordingWhoseJobCannotBeReadIsNeverDeleted() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "pm-unreadable-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: root) }
        let paths = CTPaths(root: root)
        let model = CallTranscription(installer: CTInstaller(paths: paths, fetcher: NoFetch()))
        func folder(_ id: String, audio: Bool, job: String?) throws -> URL {
            let url = paths.recordings.appending(path: id, directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            if audio { try CTAudio.write([Float](repeating: 0.1, count: 16_000), to: url.appending(path: "call-000.wav")) }
            if let job { try Data(job.utf8).write(to: url.appending(path: "job.json")) }
            return url
        }
        let damaged = try folder("meeting-1", audio: true, job: "{ this is not json")
        let missing = try folder("meeting-2", audio: true, job: nil)
        let empty = try folder("meeting-3", audio: false, job: "{ nope")
        let test = try folder("test-1", audio: true, job: nil)
        model.cleanRecordings(now: Date().addingTimeInterval(30 * 86_400))
        // Audio that may be all that is left of a meeting stays, however old; what holds nothing is cleared, and so is a settings test.
        #expect(FileManager.default.fileExists(atPath: damaged.path))
        #expect(FileManager.default.fileExists(atPath: missing.path))
        #expect(!FileManager.default.fileExists(atPath: empty.path))
        #expect(!FileManager.default.fileExists(atPath: test.path))
    }
}
#endif
