#if os(macOS)
import AppKit
import AVFoundation
import CoreAudio
import Observation

// MARK: - Permissions

/// The two permissions recording needs: the microphone, and recording other apps' audio ("System Audio Recording Only" under
/// Privacy & Security → Screen & System Audio Recording).
nonisolated enum CTPermission: Equatable, Sendable {
    case granted, denied, notAsked

    static var microphone: CTPermission {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: .granted
        case .notDetermined: .notAsked
        default: .denied
        }
    }

    static func requestMicrophone() async -> CTPermission {
        _ = await AVCaptureDevice.requestAccess(for: .audio)
        return microphone
    }

    /// macOS has no public call that reads this permission, so pm asks TCC directly (a private call open-source tap recorders use); if that
    /// is unavailable the state is unknown until a recording is tried.
    static var systemAudio: CTPermission {
        guard let preflight = TCC.preflight else { return .notAsked }
        switch preflight(TCC.service, nil) {
        case 0: return .granted
        case 1: return .denied
        default: return .notAsked
        }
    }

    static func requestSystemAudio() async -> CTPermission {
        guard let request = TCC.request else { return systemAudio }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            request(TCC.service, nil) { _ in continuation.resume() }
        }
        return systemAudio
    }

    static func openSystemSettings(systemAudio: Bool) {
        let anchor = systemAudio ? "Privacy_ScreenCapture" : "Privacy_Microphone"
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)") { NSWorkspace.shared.open(url) }
    }

    private enum TCC {
        typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
        typealias Request = @convention(c) (CFString, CFDictionary?, @escaping @Sendable (Bool) -> Void) -> Void
        nonisolated(unsafe) static let service = "kTCCServiceAudioCapture" as CFString
        nonisolated(unsafe) static let handle = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW)
        static let preflight: Preflight? = handle.flatMap { dlsym($0, "TCCAccessPreflight") }.map { unsafeBitCast($0, to: Preflight.self) }
        static let request: Request? = handle.flatMap { dlsym($0, "TCCAccessRequest") }.map { unsafeBitCast($0, to: Request.self) }
    }
}

// MARK: - Devices

nonisolated struct CTInputDevice: Hashable, Sendable {
    var uid: String
    var name: String
}

nonisolated enum CTAudioDevices {
    /// The Mac's audio inputs (microphones, headsets, interfaces), leaving out pm's own private devices.
    static func inputs() -> [CTInputDevice] {
        var size: UInt32 = 0
        var address = Self.address(kAudioHardwarePropertyDevices)
        guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr else { return [] }
        var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &ids) == noErr else { return [] }
        return ids.compactMap { id in
            var streams = Self.address(kAudioDevicePropertyStreams, scope: kAudioObjectPropertyScopeInput)
            var streamSize: UInt32 = 0
            guard AudioObjectGetPropertyDataSize(id, &streams, 0, nil, &streamSize) == noErr, streamSize > 0,
                  let uid = string(id, kAudioDevicePropertyDeviceUID), !uid.hasPrefix("pm-"),
                  let name = string(id, kAudioObjectPropertyName) else { return nil }
            return CTInputDevice(uid: uid, name: name)
        }
    }

    static func device(uid: String) -> AudioDeviceID? {
        var address = Self.address(kAudioHardwarePropertyTranslateUIDToDevice)
        var cfUID = uid as CFString
        var id = AudioDeviceID(kAudioObjectUnknown)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        let status = withUnsafeMutablePointer(to: &cfUID) { pointer in
            AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, UInt32(MemoryLayout<CFString>.size), pointer, &size, &id)
        }
        return status == noErr && id != kAudioObjectUnknown ? id : nil
    }

    static func defaultOutputUID() -> String? {
        var address = Self.address(kAudioHardwarePropertyDefaultSystemOutputDevice)
        var id = AudioDeviceID(kAudioObjectUnknown)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &id) == noErr else { return nil }
        return string(id, kAudioDevicePropertyDeviceUID)
    }

    /// pm's own Core Audio process, so the tap can leave out pm's sounds.
    static func ownProcessObject() -> AudioObjectID? {
        var address = Self.address(kAudioHardwarePropertyTranslatePIDToProcessObject)
        var pid = ProcessInfo.processInfo.processIdentifier
        var object = AudioObjectID(kAudioObjectUnknown)
        var size = UInt32(MemoryLayout<AudioObjectID>.size)
        let status = AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, UInt32(MemoryLayout<pid_t>.size), &pid, &size, &object)
        return status == noErr && object != kAudioObjectUnknown ? object : nil
    }

    static func string(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
        var address = Self.address(selector)
        var value: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(id, &address, 0, nil, &size, &value) == noErr, let value else { return nil }
        return value.takeRetainedValue() as String
    }

    static func address(_ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }
}

// MARK: - Writing a track

/// Writes one source as a 16 kHz mono WAV whose first sample is the recording's start, so the mic and the call line up by time.
/// It converts whatever arrives (48 kHz stereo from the tap, 24 kHz from AirPods once their mic is on) and fills any gap (a device
/// switching rate, a dropout) with silence, so later audio stays at the right time.
nonisolated final class CTTrackWriter: @unchecked Sendable {
    static let sampleRate = 16_000.0
    /// A gap shorter than this (0.1 s) is jitter, not a dropout.
    static let tolerance: Int64 = 1_600

    /// The file being written: the whole track, or the current chunk when the recording is split.
    private(set) var url: URL
    private var file: AVAudioFile
    /// Frames written before the current chunk began.
    private var chunkStart: Int64 = 0
    private let output = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!
    private var startHostTime: UInt64
    private var pausedAt: UInt64?
    private var converter: AVAudioConverter?
    private var source: AVAudioFormat?
    private var written: Int64 = 0
    private var peak: Float = 0
    private let lock = NSLock()

    init(url: URL, startHostTime: UInt64) throws {
        self.url = url
        self.startHostTime = startHostTime
        file = try Self.open(url)
    }

    private static func open(_ url: URL) throws -> AVAudioFile {
        try AVAudioFile(forWriting: url, settings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
        ], commonFormat: .pcmFormatFloat32, interleaved: false)
    }

    /// Closes the current chunk and carries on in `next`. Returns the closed file and where it starts in the recording (seconds).
    func rotate(to next: URL) throws -> (url: URL, start: Double) {
        try lock.withLock {
            drain()
            let opened = try Self.open(next)
            file.close()
            let closed = (url, Double(chunkStart) / Self.sampleRate)
            file = opened
            url = next
            chunkStart = written
            return closed
        }
    }

    /// Where the current chunk starts in the recording (seconds).
    var currentStart: Double { lock.withLock { Double(chunkStart) / Self.sampleRate } }

    /// Frames of silence to write before audio that should start at `expected`, when `written` frames are already down.
    static func gap(written: Int64, expected: Int64) -> Int64 {
        expected - written > tolerance ? expected - written : 0
    }

    static func frames(from start: UInt64, to hostTime: UInt64) -> Int64 {
        guard hostTime > start else { return 0 }
        let nanos = AudioConvertHostTimeToNanos(hostTime - start)
        return Int64(Double(nanos) / 1_000_000_000 * sampleRate)
    }

    var duration: Double { lock.withLock { Double(written) / Self.sampleRate } }

    /// The loudest level since the last call, 0…1.
    func takeLevel() -> Float {
        lock.withLock {
            defer { peak = 0 }
            return peak
        }
    }

    func append(_ buffer: AVAudioPCMBuffer, hostTime: UInt64) {
        guard buffer.frameLength > 0 else { return }
        lock.withLock {
            guard pausedAt == nil else { return }
            peak = max(peak, Self.rms(buffer))
            // Flush the old converter before measuring the gap, so what it held back is counted.
            if source != buffer.format {
                drain()
                converter = AVAudioConverter(from: buffer.format, to: output)
                converter?.downmix = true
                source = buffer.format
            }
            let silence = Self.gap(written: written, expected: Self.frames(from: startHostTime, to: hostTime))
            if silence > 0 { writeSilence(silence) }
            convert(buffer)
        }
    }

    /// Feeds `buffer` (or, with nil, the end of the stream) through the converter and writes what comes out. The converter holds back
    /// a little audio to resample smoothly; the end of the stream flushes it.
    private func convert(_ buffer: AVAudioPCMBuffer?) {
        guard let converter else { return }
        let frames = Double(buffer?.frameLength ?? 0) * output.sampleRate / converter.inputFormat.sampleRate
        guard let converted = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: AVAudioFrameCount(frames) + 4_096) else { return }
        nonisolated(unsafe) var supplied = false
        var error: NSError?
        converter.convert(to: converted, error: &error) { _, status in
            guard let buffer, !supplied else {
                status.pointee = buffer == nil ? .endOfStream : .noDataNow
                return nil
            }
            supplied = true
            status.pointee = .haveData
            return buffer
        }
        guard error == nil, converted.frameLength > 0, (try? file.write(from: converted)) != nil else { return }
        written += Int64(converted.frameLength)
    }

    private func drain() {
        convert(nil)
        converter = nil
        source = nil
    }

    private func writeSilence(_ frames: Int64) {
        var left = frames
        while left > 0 {
            let count = AVAudioFrameCount(min(left, 16_000))
            guard let silence = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: count) else { return }
            silence.frameLength = count
            if let channel = silence.floatChannelData?[0] { channel.update(repeating: 0, count: Int(count)) }
            guard (try? file.write(from: silence)) != nil else { return }
            written += Int64(count)
            left -= Int64(count)
        }
    }

    /// Stops taking audio until `resume`; the paused time is left out of the file rather than filled with silence.
    func pause(at hostTime: UInt64) {
        lock.withLock { if pausedAt == nil { pausedAt = hostTime } }
    }

    func resume(at hostTime: UInt64) {
        lock.withLock {
            guard let pausedAt else { return }
            startHostTime += hostTime > pausedAt ? hostTime - pausedAt : 0
            self.pausedAt = nil
        }
    }

    /// Pads the track to `seconds` (so both end together) and closes the file.
    func finish(at seconds: Double) {
        lock.withLock {
            drain()
            let silence = Int64(seconds * Self.sampleRate) - written
            if silence > 0 { writeSilence(silence) }
            file.close()
        }
    }

    private static func rms(_ buffer: AVAudioPCMBuffer) -> Float {
        guard let channel = buffer.floatChannelData?[0] else { return 0 }
        let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
        let count = Int(buffer.frameLength)
        var sum: Float = 0
        for index in 0..<count {
            let sample = channel[index * stride]
            sum += sample * sample
        }
        return min(1, sqrt(sum / Float(count)) * 4)
    }
}

// MARK: - System audio

nonisolated struct CTCaptureError: LocalizedError {
    var message: String
    var errorDescription: String? { message }
    init(_ message: String, _ status: OSStatus? = nil) {
        self.message = status.map { "\(message) (\($0))" } ?? message
    }
}

/// Records everything the Mac plays (any call app, any browser) except pm itself, with a Core Audio process tap and a private
/// aggregate device. No driver needed; macOS asks once for "System Audio Recording".
nonisolated final class CTSystemAudioTap: @unchecked Sendable {
    private let writer: CTTrackWriter
    private var tap = AudioObjectID(kAudioObjectUnknown)
    private var aggregate = AudioObjectID(kAudioObjectUnknown)
    private var ioProc: AudioDeviceIOProcID?
    private var format: AVAudioFormat?
    private let lock = NSLock()
    private let queue = DispatchQueue(label: "com.seferdesign.pm.calltap", qos: .userInitiated)
    private var formatListener: AudioObjectPropertyListenerBlock?

    init(writer: CTTrackWriter) {
        self.writer = writer
    }

    func start() throws {
        let description = CATapDescription(stereoGlobalTapButExcludeProcesses: CTAudioDevices.ownProcessObject().map { [$0] } ?? [])
        description.uuid = UUID()
        description.name = "pm call recording"
        description.isPrivate = true
        description.muteBehavior = .unmuted
        var status = AudioHardwareCreateProcessTap(description, &tap)
        guard status == noErr else { throw CTCaptureError("Could not start recording system audio", status) }
        try readFormat()

        var formatAddress = CTAudioDevices.address(kAudioTapPropertyFormat)
        let listener: AudioObjectPropertyListenerBlock = { [weak self] _, _ in try? self?.readFormat() }
        formatListener = listener
        AudioObjectAddPropertyListenerBlock(tap, &formatAddress, queue, listener)

        var settings: [String: Any] = [
            kAudioAggregateDeviceNameKey: "pm call recording",
            kAudioAggregateDeviceUIDKey: "pm-\(UUID().uuidString)",
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: description.uuid.uuidString]],
        ]
        if let output = CTAudioDevices.defaultOutputUID() {
            settings[kAudioAggregateDeviceMainSubDeviceKey] = output
            settings[kAudioAggregateDeviceSubDeviceListKey] = [[kAudioSubDeviceUIDKey: output]]
        }
        status = AudioHardwareCreateAggregateDevice(settings as CFDictionary, &aggregate)
        guard status == noErr else { stop(); throw CTCaptureError("Could not set up the recording device", status) }

        status = AudioDeviceCreateIOProcIDWithBlock(&ioProc, aggregate, queue) { [weak self] _, input, inputTime, _, _ in
            guard let self, let format = self.lock.withLock({ self.format }),
                  let buffer = AVAudioPCMBuffer(pcmFormat: format, bufferListNoCopy: input, deallocator: nil) else { return }
            let hostTime = inputTime.pointee.mFlags.contains(.hostTimeValid) ? inputTime.pointee.mHostTime : mach_absolute_time()
            self.writer.append(buffer, hostTime: hostTime)
        }
        guard status == noErr else { stop(); throw CTCaptureError("Could not read system audio", status) }
        status = AudioDeviceStart(aggregate, ioProc)
        guard status == noErr else { stop(); throw CTCaptureError("Could not start the recording device", status) }
    }

    private func readFormat() throws {
        var address = CTAudioDevices.address(kAudioTapPropertyFormat)
        var description = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let status = AudioObjectGetPropertyData(tap, &address, 0, nil, &size, &description)
        guard status == noErr, let format = AVAudioFormat(streamDescription: &description) else {
            throw CTCaptureError("Could not read the system audio format", status)
        }
        lock.withLock { self.format = format }
    }

    func stop() {
        if aggregate != kAudioObjectUnknown {
            AudioDeviceStop(aggregate, ioProc)
            if let ioProc { AudioDeviceDestroyIOProcID(aggregate, ioProc) }
            AudioHardwareDestroyAggregateDevice(aggregate)
            aggregate = AudioObjectID(kAudioObjectUnknown)
            ioProc = nil
        }
        if tap != kAudioObjectUnknown {
            if let formatListener {
                var address = CTAudioDevices.address(kAudioTapPropertyFormat)
                AudioObjectRemovePropertyListenerBlock(tap, &address, queue, formatListener)
            }
            AudioHardwareDestroyProcessTap(tap)
            tap = AudioObjectID(kAudioObjectUnknown)
        }
    }
}

// MARK: - Microphone

/// Records the chosen microphone (or the system default). When the input changes format mid-call (AirPods drop to a lower rate once
/// their mic opens, or a headset is plugged in) the engine is reconfigured and recording carries on; the writer fills the gap.
nonisolated final class CTMicCapture: @unchecked Sendable {
    private let engine = AVAudioEngine()
    private let writer: CTTrackWriter
    private let deviceUID: String?
    private var observer: NSObjectProtocol?

    init(writer: CTTrackWriter, deviceUID: String?) {
        self.writer = writer
        self.deviceUID = deviceUID
    }

    func start() throws {
        if let deviceUID, var device = CTAudioDevices.device(uid: deviceUID) {
            let status = engine.inputNode.withAudioUnit { unit -> OSStatus in
                guard let unit else { return kAudioUnitErr_Uninitialized }
                return AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &device,
                                            UInt32(MemoryLayout<AudioDeviceID>.size))
            }
            guard status == noErr else { throw CTCaptureError("Could not use that microphone", status) }
        }
        observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
            self?.restart()
        }
        try begin()
    }

    private func begin() throws {
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw CTCaptureError("The microphone isn't available") }
        input.installTap(onBus: 0, bufferSize: 4_096, format: format) { [writer] buffer, time in
            writer.append(buffer, hostTime: time.isHostTimeValid ? time.hostTime : mach_absolute_time())
        }
        engine.prepare()
        try engine.start()
    }

    private func restart() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        try? begin()
    }

    func stop() {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }
}

// MARK: - Recorder

/// Records the mic and the call to two aligned WAVs (`mic.wav`, `call.wav`) in a folder, with live levels for each.
@MainActor @Observable
final class CTRecorder {
    private(set) var isRecording = false
    private(set) var isPaused = false
    private(set) var startedAt: Date?
    /// Seconds of recording so far, not counting pauses.
    private(set) var pausedTotal: Double = 0
    private var pausedSince: Date?
    private(set) var micLevel: Float = 0
    private(set) var callLevel: Float = 0
    /// The loudest each source got during the recording, so a test can say whether both were live.
    private(set) var micPeak: Float = 0
    private(set) var callPeak: Float = 0

    private var micWriter: CTTrackWriter?
    private var callWriter: CTTrackWriter?
    private var mic: CTMicCapture?
    private var tap: CTSystemAudioTap?
    private var meter: Timer?
    /// When set, the recording is split into chunks of about a minute and a half, each handed over as soon as it is closed.
    private var onChunk: ((Chunk) -> Void)?
    private var chunkIndex = 0
    private var folder: URL?
    private var quietTicks = 0

    /// A closed stretch of both tracks. `micStart` and `callStart` are where each begins in the recording (seconds).
    struct Chunk: Sendable {
        var index: Int
        var mic: URL
        var call: URL
        var micStart: Double
        var callStart: Double
        /// Where the chunk ends in the recording (seconds), so its audio can be deleted once transcribed without losing the timing.
        var callEnd: Double
        var final: Bool
    }

    /// A chunk is closed at the first quiet moment after `chunkLength` seconds, and by `maxChunkLength` whatever is happening.
    nonisolated static let chunkLength = 90.0
    nonisolated static let maxChunkLength = 150.0

    nonisolated static func chunkName(_ track: String, _ index: Int) -> String { String(format: "%@-%03d.wav", track, index) }

    struct Tracks: Sendable {
        var folder: URL
        var mic: URL
        var call: URL
        var duration: Double
    }

    func start(in folder: URL, micUID: String?, onChunk: ((Chunk) -> Void)? = nil) throws {
        guard !isRecording else { return }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let start = mach_absolute_time()
        let names = onChunk == nil ? ("mic.wav", "call.wav") : (Self.chunkName("mic", 0), Self.chunkName("call", 0))
        let micWriter = try CTTrackWriter(url: folder.appending(path: names.0), startHostTime: start)
        let callWriter = try CTTrackWriter(url: folder.appending(path: names.1), startHostTime: start)
        self.onChunk = onChunk
        self.folder = folder
        chunkIndex = 0
        quietTicks = 0
        let tap = CTSystemAudioTap(writer: callWriter)
        let mic = CTMicCapture(writer: micWriter, deviceUID: micUID)
        try tap.start()
        do { try mic.start() } catch {
            tap.stop()
            throw error
        }
        (self.micWriter, self.callWriter, self.tap, self.mic) = (micWriter, callWriter, tap, mic)
        micPeak = 0
        callPeak = 0
        pausedTotal = 0
        pausedSince = nil
        isPaused = false
        startedAt = Date()
        isRecording = true
        meter = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.readLevels() }
        }
    }

    private func readLevels() {
        micLevel = micWriter?.takeLevel() ?? 0
        callLevel = callWriter?.takeLevel() ?? 0
        micPeak = max(micPeak, micLevel)
        callPeak = max(callPeak, callLevel)
        guard onChunk != nil, !isPaused, let callWriter else { return }
        quietTicks = micLevel < 0.03 && callLevel < 0.03 ? quietTicks + 1 : 0
        let length = elapsed() - callWriter.currentStart
        if (length >= Self.chunkLength && quietTicks >= 3) || length >= Self.maxChunkLength { rotate(final: false) }
    }

    /// Closes the current chunk of both tracks (starting the next unless this is the end) and hands it over.
    private func rotate(final: Bool) {
        guard let onChunk, let folder, let micWriter, let callWriter else { return }
        let next = chunkIndex + 1
        do {
            let mic: (url: URL, start: Double)
            let call: (url: URL, start: Double)
            if final {
                mic = (micWriter.url, micWriter.currentStart)
                call = (callWriter.url, callWriter.currentStart)
            } else {
                mic = try micWriter.rotate(to: folder.appending(path: Self.chunkName("mic", next)))
                call = try callWriter.rotate(to: folder.appending(path: Self.chunkName("call", next)))
            }
            // The next chunk starts where this one ends; the last one ends where the recording does.
            let end = final ? callWriter.duration : callWriter.currentStart
            onChunk(Chunk(index: chunkIndex, mic: mic.url, call: call.url, micStart: mic.start, callStart: call.start, callEnd: end, final: final))
            chunkIndex = next
            quietTicks = 0
        } catch {
            // Could not open the next file: keep writing the current chunk and try again on the next tick.
        }
    }

    /// Seconds recorded so far, leaving out pauses.
    func elapsed(at now: Date = .now) -> Double {
        guard let startedAt else { return 0 }
        let pausedNow = pausedSince.map { now.timeIntervalSince($0) } ?? 0
        return max(0, now.timeIntervalSince(startedAt) - pausedTotal - pausedNow)
    }

    func pause() {
        guard isRecording, !isPaused else { return }
        let now = mach_absolute_time()
        micWriter?.pause(at: now)
        callWriter?.pause(at: now)
        pausedSince = Date()
        isPaused = true
    }

    func resume() {
        guard isRecording, isPaused, let pausedSince else { return }
        let now = mach_absolute_time()
        micWriter?.resume(at: now)
        callWriter?.resume(at: now)
        pausedTotal += Date().timeIntervalSince(pausedSince)
        self.pausedSince = nil
        isPaused = false
    }

    @discardableResult
    func stop() -> Tracks? {
        guard isRecording, let micWriter, let callWriter, startedAt != nil else { return nil }
        meter?.invalidate()
        meter = nil
        mic?.stop()
        tap?.stop()
        if isPaused { resume() }
        let duration = elapsed()
        micWriter.finish(at: duration)
        callWriter.finish(at: duration)
        if onChunk != nil { rotate(final: true) }
        onChunk = nil
        (mic, tap, self.micWriter, self.callWriter) = (nil, nil, nil, nil)
        isRecording = false
        isPaused = false
        self.startedAt = nil
        micLevel = 0
        callLevel = 0
        return Tracks(folder: micWriter.url.deletingLastPathComponent(), mic: micWriter.url, call: callWriter.url, duration: duration)
    }
}
#endif
