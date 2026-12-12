#if os(macOS)
import Foundation
import MetricKit
import os

/// pm's own log, for Console.app (subsystem `com.seferdesign.pm`): what the recorder did and why, kept after a crash.
nonisolated enum CTLog {
    static let recording = Logger(subsystem: "com.seferdesign.pm", category: "recording")
}

/// Collects the crash and hang reports macOS hands the app on its next launch, and keeps each as a JSON file beside the recordings
/// so a lost recording can be matched to what went wrong.
nonisolated final class DiagnosticsCollector: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    static let shared = DiagnosticsCollector()

    nonisolated static var folder: URL { URL.applicationSupportDirectory.appending(path: "PM/Diagnostics", directoryHint: .isDirectory) }

    func start() {
        MXMetricManager.shared.add(self)
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let folder = Self.folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for payload in payloads {
            let stamp = ISO8601DateFormatter().string(from: payload.timeStampEnd).replacingOccurrences(of: ":", with: "-")
            try? payload.jsonRepresentation().write(to: folder.appending(path: "diagnostic-\(stamp).json"), options: .atomic)
            let crashes = payload.crashDiagnostics?.count ?? 0, hangs = payload.hangDiagnostics?.count ?? 0
            CTLog.recording.error("Diagnostics received: \(crashes, privacy: .public) crashes, \(hangs, privacy: .public) hangs")
        }
    }
}
#endif
