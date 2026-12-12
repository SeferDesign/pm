#if os(macOS)
import AVFoundation
import CryptoKit
import Foundation
import Testing
@testable import PM

/// Serves files from memory the way the real fetcher does: appending to what is already in the partial file. It can fail partway
/// through once, to test resuming.
private final class FakeFetcher: CTFetching, @unchecked Sendable {
    var files: [URL: Data]
    var failAfter: Int?
    var hang = false
    private(set) var resumedFrom: [Int64] = []

    init(_ files: [URL: Data], failAfter: Int? = nil) {
        self.files = files
        self.failAfter = failAfter
    }

    func fetch(_ url: URL, into file: URL, progress: @escaping @Sendable (Int64) -> Void) async throws {
        if hang { try await Task.sleep(for: .seconds(60)) }
        let existing = CTInstaller.size(of: file) ?? 0
        resumedFrom.append(existing)
        guard let data = files[url] else { throw URLError(.fileDoesNotExist) }
        if !FileManager.default.fileExists(atPath: file.path) { FileManager.default.createFile(atPath: file.path, contents: nil) }
        let handle = try FileHandle(forWritingTo: file)
        defer { try? handle.close() }
        try handle.seekToEnd()
        var rest = data.subdata(in: Int(existing)..<data.count)
        if let failAfter {
            self.failAfter = nil
            rest = rest.prefix(failAfter)
            try handle.write(contentsOf: rest)
            throw URLError(.networkConnectionLost)
        }
        try handle.write(contentsOf: rest)
        progress(Int64(data.count))
    }
}

private func sha(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }

private func file(_ name: String, _ data: Data, sha256: String? = nil) -> CTFile {
    CTFile(name: name, url: URL(string: "https://example.com/\(name)")!, sha256: sha256 ?? sha(data), size: Int64(data.count))
}

private func scratch() -> CTPaths {
    CTPaths(root: FileManager.default.temporaryDirectory.appending(path: "pm-ct-\(UUID().uuidString)", directoryHint: .isDirectory))
}

@MainActor
struct CallTranscriptionInstallerTests {
    let model = Data(repeating: 7, count: 10_000)
    let tokens = Data("a 0\nb 1\n".utf8)

    func component(_ files: [CTFile]) -> CTComponent {
        CTComponent(id: "test-model", kind: .speech, title: "Test model", files: files, diskSize: 0)
    }

    @Test func checksumIsSHA256() throws {
        let url = FileManager.default.temporaryDirectory.appending(path: "pm-ct-\(UUID().uuidString)")
        try Data("hello".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        #expect(try CTChecksum.sha256(of: url) == "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824")
        #expect(CTChecksum.matches(url, "2CF24DBA5FB0A30E26E83B2AC5B9E29E1B161E5C1FA7425E73043362938B9824"))
        #expect(!CTChecksum.matches(url, String(repeating: "0", count: 64)))
    }

    @Test func installsVerifiedFilesAndSurvivesARestart() async throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let files = [file("encoder.onnx", model), file("tokens.txt", tokens)]
        let component = component(files)
        let installer = CTInstaller(paths: paths, fetcher: FakeFetcher([files[0].url: model, files[1].url: tokens]))
        #expect(installer.status(component) == .notInstalled)
        installer.install(component)
        await installer.wait(component)
        #expect(installer.status(component) == .installed)
        #expect(try Data(contentsOf: paths.folder(component).appending(path: "encoder.onnx")) == model)
        #expect(FileManager.default.fileExists(atPath: paths.marker(component).path))
        #expect(!FileManager.default.fileExists(atPath: paths.partial(files[0]).path))
        #expect(installer.diskUsage() > 0)

        // A new installer (the app relaunched) reads the same state from disk. Only catalog components are read on launch, so ask
        // directly through the marker.
        let relaunched = CTInstaller(paths: paths, fetcher: FakeFetcher([:]))
        #expect(FileManager.default.fileExists(atPath: relaunched.paths.marker(component).path))

        installer.remove(component)
        #expect(installer.status(component) == .notInstalled)
        #expect(!FileManager.default.fileExists(atPath: paths.folder(component).path))
    }

    @Test func aBadChecksumFailsDeletesTheDownloadAndCanBeRetried() async throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let wrong = file("encoder.onnx", model, sha256: String(repeating: "a", count: 64))
        let fetcher = FakeFetcher([wrong.url: model])
        let installer = CTInstaller(paths: paths, fetcher: fetcher)
        let bad = component([wrong])
        installer.install(bad)
        await installer.wait(bad)
        #expect(installer.status(bad) == .failed(CTInstallError.checksum("encoder.onnx").localizedDescription))
        #expect(!FileManager.default.fileExists(atPath: paths.partial(wrong).path))
        #expect(!FileManager.default.fileExists(atPath: paths.folder(bad).path))
        #expect(!FileManager.default.fileExists(atPath: paths.folder(bad).deletingLastPathComponent().appending(path: "test-model.staging").path))

        let good = component([file("encoder.onnx", model)])
        fetcher.files = [good.files[0].url: model]
        installer.install(good)
        await installer.wait(good)
        #expect(installer.status(good) == .installed)
    }

    @Test func aFailedDownloadResumesWhereItStopped() async throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let encoder = file("encoder.onnx", model)
        let fetcher = FakeFetcher([encoder.url: model], failAfter: 4_000)
        let installer = CTInstaller(paths: paths, fetcher: fetcher)
        let component = component([encoder])
        installer.install(component)
        await installer.wait(component)
        guard case .failed = installer.status(component) else { Issue.record("expected a failure"); return }
        #expect(CTInstaller.size(of: paths.partial(encoder)) == 4_000)

        installer.install(component)
        await installer.wait(component)
        #expect(installer.status(component) == .installed)
        #expect(fetcher.resumedFrom == [0, 4_000])
    }

    @Test func aFinishedDownloadIsNotFetchedAgain() async throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let encoder = file("encoder.onnx", model)
        try FileManager.default.createDirectory(at: paths.downloads, withIntermediateDirectories: true)
        try model.write(to: paths.partial(encoder))
        let fetcher = FakeFetcher([:])
        let installer = CTInstaller(paths: paths, fetcher: fetcher)
        let component = component([encoder])
        installer.install(component)
        await installer.wait(component)
        #expect(installer.status(component) == .installed)
        #expect(fetcher.resumedFrom.isEmpty)
    }

    @Test func cancellingShowsCancelled() async throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let encoder = file("encoder.onnx", model)
        let fetcher = FakeFetcher([encoder.url: model])
        fetcher.hang = true
        let installer = CTInstaller(paths: paths, fetcher: fetcher)
        let component = component([encoder])
        installer.install(component)
        #expect(installer.status(component).isBusy)
        try await Task.sleep(for: .milliseconds(50))
        installer.cancel(component)
        await installer.wait(component)
        #expect(installer.status(component) == .cancelled)
    }

    @Test func aHalfFinishedInstallIsClearedOnLaunch() throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let engine = paths.folder(CTCatalog.engine)
        let speakers = paths.folder(CTCatalog.speakers)
        let staging = engine.deletingLastPathComponent().appending(path: "\(CTCatalog.engine.id).staging")
        for folder in [engine, speakers, staging] { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
        try Data().write(to: paths.marker(CTCatalog.speakers))

        let installer = CTInstaller(paths: paths, fetcher: FakeFetcher([:]))
        #expect(!FileManager.default.fileExists(atPath: staging.path))
        #expect(!FileManager.default.fileExists(atPath: engine.path))
        #expect(installer.status(CTCatalog.engine) == .notInstalled)
        #expect(installer.status(CTCatalog.speakers) == .installed)

        installer.removeAll()
        #expect(!FileManager.default.fileExists(atPath: paths.root.path))
        #expect(installer.status(CTCatalog.speakers) == .notInstalled)
    }

    /// The engine arrives as an archive: only the listed files are unpacked, and each binary's signature is checked.
    @Test func unpacksOnlyTheKeptFilesAndChecksSignatures() async throws {
        let paths = scratch()
        defer { try? FileManager.default.removeItem(at: paths.root) }
        let source = paths.root.appending(path: "src/sherpa-onnx-test")
        try FileManager.default.createDirectory(at: source.appending(path: "bin"), withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: URL(fileURLWithPath: "/usr/bin/true"), to: source.appending(path: "bin/tool"))
        try FileManager.default.copyItem(at: URL(fileURLWithPath: "/usr/bin/false"), to: source.appending(path: "bin/unused"))
        let archive = paths.root.appending(path: "engine.tar.bz2")
        let tar = Process()
        tar.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
        tar.arguments = ["-cjf", archive.path, "-C", source.deletingLastPathComponent().path, "sherpa-onnx-test"]
        try tar.run()
        tar.waitUntilExit()
        let data = try Data(contentsOf: archive)

        var packed = file("engine.tar.bz2", data)
        packed.keep = ["bin/tool"]
        let engine = CTComponent(id: "engine-test", kind: .engine, title: "Engine", files: [packed], diskSize: 0)
        let installer = CTInstaller(paths: paths, fetcher: FakeFetcher([packed.url: data]))
        installer.install(engine)
        await installer.wait(engine)
        #expect(installer.status(engine) == .installed)
        #expect(FileManager.default.isExecutableFile(atPath: paths.folder(engine).appending(path: "bin/tool").path))
        #expect(!FileManager.default.fileExists(atPath: paths.folder(engine).appending(path: "bin/unused").path))

        // An unsigned binary is refused.
        try Data("#!/bin/sh\n".utf8).write(to: source.appending(path: "bin/tool"), options: .atomic)
        let tar2 = Process()
        tar2.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
        tar2.arguments = ["-cjf", archive.path, "-C", source.deletingLastPathComponent().path, "sherpa-onnx-test"]
        try tar2.run()
        tar2.waitUntilExit()
        let unsigned = try Data(contentsOf: archive)
        var packed2 = file("engine2.tar.bz2", unsigned)
        packed2.keep = ["bin/tool"]
        let engine2 = CTComponent(id: "engine-test-2", kind: .engine, title: "Engine", files: [packed2], diskSize: 0)
        let installer2 = CTInstaller(paths: paths, fetcher: FakeFetcher([packed2.url: unsigned]))
        installer2.install(engine2)
        await installer2.wait(engine2)
        #expect(installer2.status(engine2) == .failed(CTInstallError.signature("tool").localizedDescription))
        #expect(!FileManager.default.fileExists(atPath: paths.folder(engine2).path))
    }

    @Test func catalogIsPinned() {
        for component in CTCatalog.all {
            for file in component.files {
                #expect(file.sha256.count == 64, "\(file.name)")
                #expect(file.size > 0)
                #expect(file.url.scheme == "https")
                #expect(!file.url.absoluteString.contains("/main/"), "\(file.name) must point at a fixed revision")
            }
        }
        #expect(CTCatalog.speechModel("missing").id == CTCatalog.parakeet.id)
    }
}

struct CallTranscriptionEngineTests {
    @Test func readsTranscriptLines() {
        let output = """
        Started
        Real time factor (RTF): 1.255 / 55.394 = 0.023
        0.102 -- 5.548: Thanks for making time today.
        6.310 -- 12.492: Sure, before we start: can you share the timeline?
        13.000 -- 13.400:
        """
        #expect(CTOutput.segments(output) == [
            CTSegment(start: 0.102, end: 5.548, text: "Thanks for making time today."),
            CTSegment(start: 6.31, end: 12.492, text: "Sure, before we start: can you share the timeline?"),
        ])
    }

    @Test func readsDiarizationLines() {
        let output = """
        progress 50.00%
        Duration : 55.394 s
        0.031 -- 5.583 speaker_00
        6.275 -- 12.502 speaker_02
        """
        #expect(CTOutput.turns(output) == [CTSpeakerTurn(start: 0.031, end: 5.583, speaker: 0), CTSpeakerTurn(start: 6.275, end: 12.502, speaker: 2)])
    }

    @Test func modelArguments() {
        let folder = URL(fileURLWithPath: "/models/m")
        #expect(CTCatalog.parakeet.arguments(in: folder).contains("--model-type=nemo_transducer"))
        #expect(CTCatalog.whisperSmall.arguments(in: folder) == [
            "--whisper-encoder=/models/m/small.en-encoder.int8.onnx", "--whisper-decoder=/models/m/small.en-decoder.int8.onnx",
            "--tokens=/models/m/small.en-tokens.txt",
        ])
    }

    @Test func fillsGapsButNotJitter() {
        #expect(CTTrackWriter.gap(written: 16_000, expected: 16_500) == 0)
        #expect(CTTrackWriter.gap(written: 16_000, expected: 24_000) == 8_000)
        #expect(CTTrackWriter.gap(written: 16_000, expected: 8_000) == 0)
    }

    /// A Bluetooth headset dropping from 48 kHz to 24 kHz mid-recording, with a half-second gap: the file stays 16 kHz and the
    /// later audio lands at the right time.
    @Test func keepsTimeAcrossARateChange() throws {
        let url = FileManager.default.temporaryDirectory.appending(path: "pm-ct-\(UUID().uuidString).wav")
        defer { try? FileManager.default.removeItem(at: url) }
        let start = mach_absolute_time()
        let writer = try CTTrackWriter(url: url, startHostTime: start)
        func tone(_ rate: Double, seconds: Double) -> AVAudioPCMBuffer {
            let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2)!
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(rate * seconds))!
            buffer.frameLength = buffer.frameCapacity
            for channel in 0..<2 { for index in 0..<Int(buffer.frameLength) { buffer.floatChannelData![channel][index] = sin(Float(index) / 10) * 0.5 } }
            return buffer
        }
        func host(_ seconds: Double) -> UInt64 { start + AudioConvertNanosToHostTime(UInt64(seconds * 1_000_000_000)) }
        writer.append(tone(48_000, seconds: 1), hostTime: host(0))
        writer.append(tone(24_000, seconds: 1), hostTime: host(1.5))
        #expect(writer.takeLevel() > 0)
        writer.finish(at: 2.5)
        // Nothing held back by the resampler is lost: 2.5 s of audio before any end padding.
        let file = try AVAudioFile(forReading: url)
        #expect(file.fileFormat.sampleRate == 16_000)
        #expect(file.fileFormat.channelCount == 1)
        #expect(abs(Double(file.length) - 40_000) < 100)
        let samples = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))!
        try file.read(into: samples)
        func loudness(_ from: Double, _ to: Double) -> Float {
            let channel = samples.floatChannelData![0]
            let range = Int(from * 16_000)..<Int(to * 16_000)
            return range.map { abs(channel[$0]) }.max() ?? 0
        }
        #expect(loudness(0.2, 0.9) > 0.1)
        #expect(loudness(1.1, 1.45) < 0.01)
        #expect(loudness(1.6, 2.4) > 0.1)
    }
}
#endif
