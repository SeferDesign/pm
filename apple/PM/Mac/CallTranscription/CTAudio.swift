#if os(macOS)
import AVFoundation

/// Small WAV jobs on 16 kHz mono files: cutting a speaker's sample out of a chunk, and putting samples in front of a chunk.
nonisolated enum CTAudio {
    static let sampleRate = CTTrackWriter.sampleRate
    private static let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!

    static func duration(_ url: URL) -> Double {
        guard let file = try? AVAudioFile(forReading: url) else { return 0 }
        return Double(file.length) / file.fileFormat.sampleRate
    }

    /// A WAV whose writer died before closing it (a crash, a kill, a power cut) holds all its samples, but its header still says there
    /// are none: the sizes are only written on close, so it reads as empty. This sets them from the file's length. Returns whether the
    /// file needed it. Only a header that says 0 (or more than the file holds) is touched; a closed file is left alone.
    @discardableResult
    static func repair(_ url: URL) -> Bool {
        guard let handle = try? FileHandle(forUpdating: url) else { return false }
        defer { try? handle.close() }
        guard let size = try? handle.seekToEnd(), size >= 44 else { return false }
        func read(at offset: UInt64, _ count: Int) -> Data? {
            guard (try? handle.seek(toOffset: offset)) != nil, let data = try? handle.read(upToCount: count), data.count == count else { return nil }
            return data
        }
        func le32(_ data: Data) -> UInt64 { data.enumerated().reduce(0) { $0 | UInt64($1.element) << (8 * UInt64($1.offset)) } }
        func bytes(_ value: UInt64) -> Data { Data((0..<4).map { UInt8(truncatingIfNeeded: value >> (8 * UInt64($0))) }) }
        guard let head = read(at: 0, 12), head.prefix(4) == Data("RIFF".utf8), head.suffix(4) == Data("WAVE".utf8) else { return false }
        var blockAlign: UInt64 = 2
        var offset: UInt64 = 12
        while offset + 8 <= size {
            guard let chunk = read(at: offset, 8) else { return false }
            let id = String(decoding: chunk.prefix(4), as: UTF8.self)
            let length = le32(chunk.suffix(4))
            if id == "fmt ", let align = read(at: offset + 8 + 12, 2) { blockAlign = max(1, le32(align)) }
            if id == "data" {
                let start = offset + 8
                let actual = size - start
                guard length == 0 || length > actual else { return false }
                let whole = actual - actual % blockAlign
                guard whole > 0 else { return false }
                do {
                    try handle.truncate(atOffset: start + whole)
                    try handle.seek(toOffset: offset + 4)
                    try handle.write(contentsOf: bytes(whole))
                    try handle.seek(toOffset: 4)
                    try handle.write(contentsOf: bytes(start + whole - 8))
                    return true
                } catch {
                    return false
                }
            }
            offset += 8 + length + (length & 1)
        }
        return false
    }

    /// The samples from `from` to `to` seconds (to the end when nil).
    static func read(_ url: URL, from: Double = 0, to: Double? = nil) throws -> [Float] {
        let file = try AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false)
        let rate = file.processingFormat.sampleRate
        let first = AVAudioFramePosition(max(0, from) * rate)
        let last = min(file.length, to.map { AVAudioFramePosition($0 * rate) } ?? file.length)
        guard last > first, let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(last - first)) else { return [] }
        file.framePosition = first
        try file.read(into: buffer, frameCount: AVAudioFrameCount(last - first))
        guard let channel = buffer.floatChannelData?[0] else { return [] }
        return Array(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
    }

    static func write(_ samples: [Float], to url: URL) throws {
        let file = try AVAudioFile(forWriting: url, settings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
        ], commonFormat: .pcmFormatFloat32, interleaved: false)
        guard !samples.isEmpty, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)) else { return }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { buffer.floatChannelData![0].update(from: $0.baseAddress!, count: samples.count) }
        try file.write(from: buffer)
    }

    /// Writes each known speaker's sample, 1.5 s of silence apart, then 3 s of silence and the chunk, into `url`. Says where each
    /// sample sits and where the chunk starts, so diarization of the result can be read back (`CTTranscript.mapChunk`).
    static func stitch(references: [(Int, URL)], chunk: URL, into url: URL) throws -> (references: [CTTranscript.Reference], chunkStart: Double) {
        var samples: [Float] = []
        var placed: [CTTranscript.Reference] = []
        for (speaker, sample) in references {
            let audio = try read(sample)
            guard !audio.isEmpty else { continue }
            let start = Double(samples.count) / sampleRate
            samples += audio
            placed.append(CTTranscript.Reference(speaker: speaker, start: start, end: Double(samples.count) / sampleRate))
            samples += [Float](repeating: 0, count: Int(1.5 * sampleRate))
        }
        if !placed.isEmpty { samples += [Float](repeating: 0, count: Int(1.5 * sampleRate)) }
        let chunkStart = Double(samples.count) / sampleRate
        samples += try read(chunk)
        try write(samples, to: url)
        return (placed, chunkStart)
    }
}
#endif
