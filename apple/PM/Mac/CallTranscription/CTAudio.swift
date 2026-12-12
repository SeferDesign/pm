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
