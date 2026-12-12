#if os(macOS)
import AppKit
import AVFoundation
import CoreAudio
import Observation
import os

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
    /// Host time of the last buffer taken, and what went wrong with the last write (cleared by the next one that works).
    private var lastAppend: UInt64
    private var failure: String?

    init(url: URL, startHostTime: UInt64) throws {
        self.url = url
        self.startHostTime = startHostTime
        lastAppend = startHostTime
        file = try Self.open(url)
    }

    private static func open(_ url: URL) throws -> AVAudioFile {
        try AVAudioFile(forWriting: url, settings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
        ], commonFormat: .pcmFormatFloat32, interleaved: false)
    }

    /// A file opened for the next chunk, not yet written to. Opening is the part that can fail (no space, no folder), so it is done
    /// first for every track; `commit` then swaps without failing.
    struct Pending {
        fileprivate let file: AVAudioFile
        let url: URL
        /// Throws the file away, leaving the writer as it was.
        func discard() { try? FileManager.default.removeItem(at: url) }
    }

    /// Opens the file for the next chunk without touching what is being written. No lock is held, so the audio thread never waits on the disk.
    func open(next url: URL) throws -> Pending {
        Pending(file: try Self.open(url), url: url)
    }

    /// Closes the current chunk and carries on in the pending file. Returns the closed file and where it starts in the recording (seconds).
    func commit(_ pending: Pending) -> (url: URL, start: Double) {
        lock.withLock {
            drain()
            file.close()
            let closed = (url, Double(chunkStart) / Self.sampleRate)
            file = pending.file
            url = pending.url
            chunkStart = written
            return closed
        }
    }

    /// Closes the current chunk and carries on in `next`. Returns the closed file and where it starts in the recording (seconds).
    func rotate(to next: URL) throws -> (url: URL, start: Double) {
        commit(try open(next: next))
    }

    /// Moves two tracks to their next chunks together: both files open first, and if the second cannot, the first is thrown away and
    /// neither track has changed. (Rotating one and not the other would leave the tracks out of step.)
    static func rotate(_ first: CTTrackWriter, to nextFirst: URL, _ second: CTTrackWriter, to nextSecond: URL) throws
        -> (first: (url: URL, start: Double), second: (url: URL, start: Double)) {
        let one = try first.open(next: nextFirst)
        let two: Pending
        do { two = try second.open(next: nextSecond) } catch {
            one.discard()
            throw error
        }
        return (first.commit(one), second.commit(two))
    }

    /// Seconds since the last buffer arrived (a source that has gone quiet is not necessarily silent: a working one keeps delivering).
    func secondsSinceAudio(now: UInt64 = mach_absolute_time()) -> Double {
        let last = lock.withLock { lastAppend }
        return Double(AudioConvertHostTimeToNanos(now > last ? now - last : 0)) / 1_000_000_000
    }

    /// What went wrong with the last write to disk, nil when the last one worked.
    var problem: String? { lock.withLock { failure } }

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
            lastAppend = mach_absolute_time()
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
        guard error == nil, converted.frameLength > 0, write(converted) else { return }
        written += Int64(converted.frameLength)
    }

    /// Writes to the file, remembering a failure (a full disk, say) so the recorder can say so instead of recording nothing in silence.
    private func write(_ buffer: AVAudioPCMBuffer) -> Bool {
        do {
            try file.write(from: buffer)
            failure = nil
            return true
        } catch {
            failure = "Could not save audio to disk: \(error.localizedDescription)"
            return false
        }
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
            guard write(silence) else { return }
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
            lastAppend = hostTime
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

/// Something a capture source is struggling with, readable from any thread.
nonisolated final class CTTrouble: @unchecked Sendable {
    private let lock = NSLock()
    private var text: String?
    var value: String? {
        get { lock.withLock { text } }
        set { lock.withLock { text = newValue } }
    }
}

/// Records everything the Mac plays (any call app, any browser) except pm itself, with a Core Audio process tap and a private
/// aggregate device. No driver needed; macOS asks once for "System Audio Recording".
///
/// The aggregate device is clocked by the output device that was the default when it was built, so when the default changes (AirPods
/// connect, a display's speakers are chosen) or the Mac wakes from sleep it is built again; the writer fills the gap with silence.
nonisolated final class CTSystemAudioTap: @unchecked Sendable {
    private let writer: CTTrackWriter
    private var tap = AudioObjectID(kAudioObjectUnknown)
    private var aggregate = AudioObjectID(kAudioObjectUnknown)
    private var ioProc: AudioDeviceIOProcID?
    private var format: AVAudioFormat?
    private let lock = NSLock()
    /// Audio arrives here.
    private let queue = DispatchQueue(label: "com.seferdesign.pm.calltap", qos: .userInitiated)
    /// Building, rebuilding and tearing down happen here, one at a time.
    private let control = DispatchQueue(label: "com.seferdesign.pm.calltap.control")
    private var formatListener: AudioObjectPropertyListenerBlock?
    private var outputListener: AudioObjectPropertyListenerBlock?
    private var running = false
    private var retry: DispatchWorkItem?
    let trouble = CTTrouble()

    init(writer: CTTrackWriter) {
        self.writer = writer
    }

    func start() throws {
        try control.sync {
            try build()
            running = true
            var address = CTAudioDevices.address(kAudioHardwarePropertyDefaultSystemOutputDevice)
            let listener: AudioObjectPropertyListenerBlock = { [weak self] _, _ in self?.restart() }
            outputListener = listener
            AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, control, listener)
        }
    }

    /// Builds the tap again (the default output changed, the Mac woke up); tries again every few seconds until it works.
    func restart() {
        control.async { [self] in
            guard running else { return }
            retry?.cancel()
            teardown()
            attempt(1)
        }
    }

    private func attempt(_ number: Int) {
        do {
            try build()
            trouble.value = nil
            CTLog.recording.notice("System audio tap rebuilt")
        } catch {
            teardown()
            trouble.value = "System audio stopped; trying again…"
            CTLog.recording.error("System audio tap could not be rebuilt: \(error.localizedDescription, privacy: .public)")
            let item = DispatchWorkItem { [weak self] in
                guard let self, self.running else { return }
                self.attempt(number + 1)
            }
            retry = item
            control.asyncAfter(deadline: .now() + .seconds(min(10, 2 * number)), execute: item)
        }
    }

    private func build() throws {
        let description = CATapDescription(stereoGlobalTapButExcludeProcesses: CTAudioDevices.ownProcessObject().map { [$0] } ?? [])
        description.uuid = UUID()
        description.name = "pm call recording"
        description.isPrivate = true
        description.muteBehavior = .unmuted
        var status = AudioHardwareCreateProcessTap(description, &tap)
        guard status == noErr else { throw CTCaptureError("Could not start recording system audio", status) }
        do {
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
            guard status == noErr else { throw CTCaptureError("Could not set up the recording device", status) }

            status = AudioDeviceCreateIOProcIDWithBlock(&ioProc, aggregate, queue) { [weak self] _, input, inputTime, _, _ in
                guard let self, let format = self.lock.withLock({ self.format }),
                      let buffer = AVAudioPCMBuffer(pcmFormat: format, bufferListNoCopy: input, deallocator: nil) else { return }
                let hostTime = inputTime.pointee.mFlags.contains(.hostTimeValid) ? inputTime.pointee.mHostTime : mach_absolute_time()
                self.writer.append(buffer, hostTime: hostTime)
            }
            guard status == noErr else { throw CTCaptureError("Could not read system audio", status) }
            status = AudioDeviceStart(aggregate, ioProc)
            guard status == noErr else { throw CTCaptureError("Could not start the recording device", status) }
        } catch {
            teardown()
            throw error
        }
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
        control.sync {
            running = false
            retry?.cancel()
            if let outputListener {
                var address = CTAudioDevices.address(kAudioHardwarePropertyDefaultSystemOutputDevice)
                AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, control, outputListener)
                self.outputListener = nil
            }
            teardown()
        }
    }

    private func teardown() {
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
                self.formatListener = nil
            }
            AudioHardwareDestroyProcessTap(tap)
            tap = AudioObjectID(kAudioObjectUnknown)
        }
    }
}

// MARK: - Microphone

/// Records the chosen microphone (or the system default). When the input changes format mid-call (AirPods drop to a lower rate once
/// their mic opens, or a headset is plugged in) the engine is reconfigured and recording carries on; the writer fills the gap.
///
/// Everything that touches the engine runs on one queue: a configuration change arrives on whatever thread Core Audio picks, and
/// reconfiguring while `stop` runs is a crash. If the engine cannot be restarted it is tried again every few seconds until it can, and
/// `trouble` says so meanwhile.
nonisolated final class CTMicCapture: @unchecked Sendable {
    private let engine = AVAudioEngine()
    private let writer: CTTrackWriter
    private let deviceUID: String?
    private let queue = DispatchQueue(label: "com.seferdesign.pm.micengine")
    private var observer: NSObjectProtocol?
    private var stopped = true
    private var retry: DispatchWorkItem?
    let trouble = CTTrouble()

    init(writer: CTTrackWriter, deviceUID: String?) {
        self.writer = writer
        self.deviceUID = deviceUID
    }

    func start() throws {
        try queue.sync {
            if let deviceUID, var device = CTAudioDevices.device(uid: deviceUID) {
                let status = engine.inputNode.withAudioUnit { unit -> OSStatus in
                    guard let unit else { return kAudioUnitErr_Uninitialized }
                    return AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &device,
                                                UInt32(MemoryLayout<AudioDeviceID>.size))
                }
                guard status == noErr else { throw CTCaptureError("Could not use that microphone", status) }
            }
            stopped = false
            observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
                self?.restartNow()
            }
            do { try begin() } catch {
                stopped = true
                if let observer { NotificationCenter.default.removeObserver(observer) }
                observer = nil
                throw error
            }
        }
    }

    /// Only call on `queue`.
    private func begin() throws {
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw CTCaptureError("The microphone isn't available") }
        input.removeTap(onBus: 0)
        // No format: the tap takes whatever the input is now. Naming one that has since changed raises an exception Swift cannot catch.
        input.installTap(onBus: 0, bufferSize: 4_096, format: nil) { [writer] buffer, time in
            writer.append(buffer, hostTime: time.isHostTimeValid ? time.hostTime : mach_absolute_time())
        }
        engine.prepare()
        try engine.start()
    }

    /// Stops and starts the engine again (the input changed, the Mac woke up, or nothing has arrived for a while).
    func restartNow() {
        queue.async { [self] in
            guard !stopped else { return }
            retry?.cancel()
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
            attempt(1)
        }
    }

    private func attempt(_ number: Int) {
        guard !stopped else { return }
        do {
            try begin()
            trouble.value = nil
            CTLog.recording.notice("Microphone restarted")
        } catch {
            trouble.value = "The microphone stopped; trying again…"
            CTLog.recording.error("Microphone could not restart: \(error.localizedDescription, privacy: .public)")
            let item = DispatchWorkItem { [weak self] in self?.attempt(number + 1) }
            retry = item
            queue.asyncAfter(deadline: .now() + .seconds(min(10, 2 * number)), execute: item)
        }
    }

    func stop() {
        queue.sync {
            stopped = true
            retry?.cancel()
            if let observer { NotificationCenter.default.removeObserver(observer) }
            observer = nil
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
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
    /// Something wrong with the recording right now (the mic stopped, the disk is filling), for the panel to say; nil when all is well.
    private(set) var warning: String?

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
    private var ticks = 0
    private var lowDisk = false
    private var lastMicRestart = Date.distantPast
    /// Keeps macOS from napping or suddenly ending pm while it records.
    private var activity: NSObjectProtocol?
    private var wakeObserver: NSObjectProtocol?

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
    /// Recording does not start with less than this free, and warns below `warnFreeBytes`.
    nonisolated static let minimumFreeBytes: Int64 = 500_000_000
    nonisolated static let warnFreeBytes: Int64 = 200_000_000
    /// A microphone that has delivered nothing for this long (seconds) is restarted: a working one delivers even in silence.
    nonisolated static let micSilenceLimit = 10.0

    nonisolated static func chunkName(_ track: String, _ index: Int) -> String { String(format: "%@-%03d.wav", track, index) }

    nonisolated static func freeBytes(at url: URL) -> Int64? {
        (try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?.volumeAvailableCapacityForImportantUsage
    }

    struct Tracks: Sendable {
        var folder: URL
        var mic: URL
        var call: URL
        var duration: Double
    }

    func start(in folder: URL, micUID: String?, onChunk: ((Chunk) -> Void)? = nil) throws {
        guard !isRecording else { return }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if let free = Self.freeBytes(at: folder), free < Self.minimumFreeBytes {
            throw CTCaptureError("There is not enough free disk space to record (\(free / 1_000_000) MB left; pm needs at least \(Self.minimumFreeBytes / 1_000_000) MB).")
        }
        let start = mach_absolute_time()
        let names = onChunk == nil ? ("mic.wav", "call.wav") : (Self.chunkName("mic", 0), Self.chunkName("call", 0))
        let micWriter = try CTTrackWriter(url: folder.appending(path: names.0), startHostTime: start)
        let callWriter = try CTTrackWriter(url: folder.appending(path: names.1), startHostTime: start)
        self.onChunk = onChunk
        self.folder = folder
        chunkIndex = 0
        quietTicks = 0
        ticks = 0
        lowDisk = false
        warning = nil
        lastMicRestart = .distantPast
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
        activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .suddenTerminationDisabled], reason: "Recording a meeting")
        wakeObserver = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.recoverAfterWake() }
        }
        CTLog.recording.notice("Recording started")
        meter = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.readLevels() }
        }
    }

    /// The Mac woke from sleep: whatever the audio hardware was doing before is not to be trusted, so both sources start again.
    private func recoverAfterWake() {
        guard isRecording else { return }
        CTLog.recording.notice("Woke from sleep while recording")
        mic?.restartNow()
        tap?.restart()
    }

    private func readLevels() {
        micLevel = micWriter?.takeLevel() ?? 0
        callLevel = callWriter?.takeLevel() ?? 0
        micPeak = max(micPeak, micLevel)
        callPeak = max(callPeak, callLevel)
        ticks += 1
        checkHealth()
        guard onChunk != nil, !isPaused, let callWriter else { return }
        quietTicks = micLevel < 0.03 && callLevel < 0.03 ? quietTicks + 1 : 0
        let length = elapsed() - callWriter.currentStart
        if (length >= Self.chunkLength && quietTicks >= 3) || length >= Self.maxChunkLength { rotate(final: false) }
    }

    /// What is wrong with the recording, if anything: a write that failed, a source that is struggling or has gone quiet, a filling disk.
    private func checkHealth() {
        if ticks % 50 == 0, let folder, let free = Self.freeBytes(at: folder) { lowDisk = free < Self.warnFreeBytes }
        var found: String?
        if let problem = micWriter?.problem ?? callWriter?.problem {
            found = problem
        } else if let trouble = mic?.trouble.value ?? tap?.trouble.value {
            found = trouble
        } else if !isPaused, let micWriter, micWriter.secondsSinceAudio() > Self.micSilenceLimit {
            found = "No audio from the microphone; restarting it…"
            if Date().timeIntervalSince(lastMicRestart) > Self.micSilenceLimit {
                lastMicRestart = Date()
                CTLog.recording.error("No microphone audio for \(Self.micSilenceLimit, privacy: .public) s; restarting it")
                mic?.restartNow()
            }
        } else if lowDisk {
            found = "The disk is almost full; the recording may stop."
        }
        if found != warning { warning = found }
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
                (mic, call) = try CTTrackWriter.rotate(micWriter, to: folder.appending(path: Self.chunkName("mic", next)),
                                                       callWriter, to: folder.appending(path: Self.chunkName("call", next)))
            }
            // The next chunk starts where this one ends; the last one ends where the recording does.
            let end = final ? callWriter.duration : callWriter.currentStart
            onChunk(Chunk(index: chunkIndex, mic: mic.url, call: call.url, micStart: mic.start, callStart: call.start, callEnd: end, final: final))
            chunkIndex = next
            quietTicks = 0
        } catch {
            // Could not open the next files (neither track has changed): keep writing the current chunk and try again on the next tick.
            CTLog.recording.error("Could not start the next chunk: \(error.localizedDescription, privacy: .public)")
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
        if let wakeObserver { NSWorkspace.shared.notificationCenter.removeObserver(wakeObserver) }
        wakeObserver = nil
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
        warning = nil
        if let activity { ProcessInfo.processInfo.endActivity(activity) }
        activity = nil
        CTLog.recording.notice("Recording stopped after \(duration, privacy: .public) s")
        return Tracks(folder: micWriter.url.deletingLastPathComponent(), mic: micWriter.url, call: callWriter.url, duration: duration)
    }
}
#endif
