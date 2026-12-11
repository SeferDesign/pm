#if os(macOS)
import CryptoKit
import Foundation
import Observation
import Security

/// Where Call Transcription keeps what it downloads: `bin/<engine>`, `models/<model>`, and `downloads/` for files still arriving.
nonisolated struct CTPaths: Sendable {
    var root: URL

    static let standard = CTPaths(root: URL.applicationSupportDirectory.appending(path: "PM/CallTranscription", directoryHint: .isDirectory))

    var downloads: URL { root.appending(path: "downloads", directoryHint: .isDirectory) }
    var recordings: URL { root.appending(path: "recordings", directoryHint: .isDirectory) }

    func folder(_ component: CTComponent) -> URL {
        root.appending(path: component.kind == .engine ? "bin" : "models", directoryHint: .isDirectory)
            .appending(path: component.id, directoryHint: .isDirectory)
    }

    /// Written last, once every file is verified and in place: a folder without it is a half-finished install.
    func marker(_ component: CTComponent) -> URL { folder(component).appending(path: ".installed") }

    func partial(_ file: CTFile) -> URL { downloads.appending(path: "\(file.sha256).part") }
}

/// A step's state, as Settings shows it.
nonisolated enum CTInstallStatus: Equatable, Sendable {
    case notInstalled
    /// The fraction of the download received, 0…1.
    case downloading(Double)
    case verifying
    case installed
    case cancelled
    case failed(String)

    var isBusy: Bool {
        switch self {
        case .downloading, .verifying: true
        default: false
        }
    }
}

nonisolated enum CTInstallError: LocalizedError, Equatable {
    case checksum(String)
    case unpack(String)
    case signature(String)
    case http(Int)

    var errorDescription: String? {
        switch self {
        case .checksum(let name): "\(name) did not match its expected checksum, so it was deleted."
        case .unpack(let detail): "Could not unpack the engine: \(detail)"
        case .signature(let name): "\(name) is not validly signed, so pm will not run it."
        case .http(let code): "The download failed (HTTP \(code))."
        }
    }
}

nonisolated enum CTChecksum {
    /// The file's SHA-256 as lowercase hex, read a megabyte at a time.
    static func sha256(of url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    static func matches(_ url: URL, _ expected: String) -> Bool {
        (try? sha256(of: url)) == expected.lowercased()
    }
}

/// Downloads `url` into `file`, appending to what is already there (an HTTP range request), so a cancelled or failed download
/// resumes. `progress` gets the file's size so far.
nonisolated protocol CTFetching: Sendable {
    func fetch(_ url: URL, into file: URL, progress: @escaping @Sendable (Int64) -> Void) async throws
}

/// Installs, checks and removes Call Transcription's components. Each step's state comes from disk (a component is installed when
/// its marker exists), so it survives restarts; a half-finished install is cleared on launch and partial downloads are resumed.
@MainActor @Observable
final class CTInstaller {
    private(set) var statuses: [String: CTInstallStatus] = [:]
    let paths: CTPaths
    private let fetcher: CTFetching
    private var tasks: [String: Task<Void, Never>] = [:]

    init(paths: CTPaths = .standard, fetcher: CTFetching = CTURLSessionFetcher()) {
        self.paths = paths
        self.fetcher = fetcher
        recover()
    }

    func status(_ component: CTComponent) -> CTInstallStatus { statuses[component.id] ?? .notInstalled }

    func isInstalled(_ component: CTComponent) -> Bool { status(component) == .installed }

    /// Clears what an install interrupted by a quit left behind (staging folders, folders without a marker) and reads each step's state.
    func recover() {
        let fm = FileManager.default
        // Not while an install is running: its staging folder is in use.
        for parent in tasks.isEmpty ? [paths.root.appending(path: "bin"), paths.root.appending(path: "models")] : [] {
            for item in (try? fm.contentsOfDirectory(at: parent, includingPropertiesForKeys: nil)) ?? [] {
                let known = CTCatalog.all.contains { paths.folder($0).standardizedFileURL == item.standardizedFileURL }
                if item.lastPathComponent.hasSuffix(".staging") || (known && !fm.fileExists(atPath: item.appending(path: ".installed").path)) {
                    try? fm.removeItem(at: item)
                }
            }
        }
        for component in CTCatalog.all where !(statuses[component.id]?.isBusy ?? false) {
            statuses[component.id] = fm.fileExists(atPath: paths.marker(component).path) ? .installed : .notInstalled
        }
    }

    func install(_ component: CTComponent) {
        guard !status(component).isBusy, !isInstalled(component) else { return }
        statuses[component.id] = .downloading(0)
        tasks[component.id] = Task { [weak self] in
            await self?.run(component)
            self?.tasks[component.id] = nil
        }
    }

    /// Stops a download; what arrived so far is kept, so Install picks up where it left off.
    func cancel(_ component: CTComponent) {
        tasks[component.id]?.cancel()
    }

    /// Waits for a running install (for tests).
    func wait(_ component: CTComponent) async {
        await tasks[component.id]?.value
    }

    private func run(_ component: CTComponent) async {
        let fm = FileManager.default
        let total = Double(max(component.downloadSize, 1))
        do {
            try fm.createDirectory(at: paths.downloads, withIntermediateDirectories: true)
            var done: Int64 = 0
            for file in component.files {
                let part = paths.partial(file)
                // A partial file larger than the real one can't be resumed.
                if let size = Self.size(of: part), size > file.size { try? fm.removeItem(at: part) }
                if Self.size(of: part) != file.size {
                    let before = done
                    try await fetcher.fetch(file.url, into: part) { [weak self] received in
                        let fraction = Double(before + received) / total
                        Task { @MainActor in
                            guard let self, case .downloading = self.statuses[component.id] else { return }
                            self.statuses[component.id] = .downloading(min(fraction, 1))
                        }
                    }
                }
                try Task.checkCancellation()
                done += file.size
            }
            statuses[component.id] = .verifying
            try await Self.place(component, paths: paths)
            statuses[component.id] = .installed
        } catch is CancellationError {
            statuses[component.id] = .cancelled
        } catch let error as URLError where error.code == .cancelled {
            statuses[component.id] = .cancelled
        } catch {
            statuses[component.id] = .failed(error.localizedDescription)
        }
    }

    /// Verifies every downloaded file, puts them in a staging folder (unpacking the engine's archive), checks the engine's code
    /// signatures, then moves the folder into place and writes its marker. Off the main thread: hashing a 650 MB model takes a while.
    nonisolated static func place(_ component: CTComponent, paths: CTPaths) async throws {
        try await Task.detached(priority: .utility) {
            let fm = FileManager.default
            let folder = paths.folder(component)
            let staging = folder.deletingLastPathComponent().appending(path: "\(component.id).staging", directoryHint: .isDirectory)
            try? fm.removeItem(at: staging)
            try fm.createDirectory(at: staging, withIntermediateDirectories: true)
            do {
                for file in component.files {
                    let part = paths.partial(file)
                    guard CTChecksum.matches(part, file.sha256) else {
                        try? fm.removeItem(at: part)
                        throw CTInstallError.checksum(file.name)
                    }
                    if let keep = file.keep {
                        try unpack(part, keep: keep, into: staging)
                    } else {
                        try fm.moveItem(at: part, to: staging.appending(path: file.name))
                    }
                }
                try prepareExecutables(in: staging)
                try? fm.removeItem(at: folder)
                try fm.moveItem(at: staging, to: folder)
                let manifest = component.files.map { "\($0.name) \($0.sha256)" }.joined(separator: "\n")
                try Data(manifest.utf8).write(to: paths.marker(component))
                for file in component.files where file.keep != nil { try? fm.removeItem(at: paths.partial(file)) }
            } catch {
                try? fm.removeItem(at: staging)
                throw error
            }
        }.value
    }

    /// Unpacks only `keep` (paths under the archive's top folder) into `folder`, keeping their bin/ and lib/ layout.
    nonisolated private static func unpack(_ archive: URL, keep: [String], into folder: URL) throws {
        let list = Process()
        list.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
        list.arguments = ["-tjf", archive.path]
        let pipe = Pipe()
        list.standardOutput = pipe
        list.standardError = FileHandle.nullDevice
        try list.run()
        let listing = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        list.waitUntilExit()
        guard let top = listing.split(separator: "\n").first?.split(separator: "/").first.map(String.init) else {
            throw CTInstallError.unpack("the archive is empty")
        }
        let tar = Process()
        tar.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
        tar.arguments = ["-xjf", archive.path, "-C", folder.path, "--strip-components", "1"] + keep.map { "\(top)/\($0)" }
        tar.standardError = FileHandle.nullDevice
        try tar.run()
        tar.waitUntilExit()
        guard tar.terminationStatus == 0 else { throw CTInstallError.unpack("tar exited with \(tar.terminationStatus)") }
        for path in keep where !FileManager.default.fileExists(atPath: folder.appending(path: path).path) {
            throw CTInstallError.unpack("\(path) is missing")
        }
    }

    /// Takes the quarantine flag off the files pm just downloaded and verified (and only those), makes the tools executable, and
    /// refuses any binary or library whose code signature is not valid (an ad hoc signature is fine).
    nonisolated private static func prepareExecutables(in folder: URL) throws {
        let fm = FileManager.default
        guard let walker = fm.enumerator(at: folder, includingPropertiesForKeys: [.isRegularFileKey]) else { return }
        for case let url as URL in walker {
            removexattr(url.path, "com.apple.quarantine", 0)
            let inBin = url.deletingLastPathComponent().lastPathComponent == "bin"
            guard inBin || url.pathExtension == "dylib" else { continue }
            if inBin { try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: url.path) }
            var code: SecStaticCode?
            guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code,
                  SecStaticCodeCheckValidity(code, [], nil) == errSecSuccess
            else { throw CTInstallError.signature(url.lastPathComponent) }
        }
    }

    /// Removes one component (for example a speech model you no longer use).
    func remove(_ component: CTComponent) {
        cancel(component)
        try? FileManager.default.removeItem(at: paths.folder(component))
        for file in component.files { try? FileManager.default.removeItem(at: paths.partial(file)) }
        statuses[component.id] = .notInstalled
    }

    /// Removes everything Call Transcription downloaded or recorded.
    func removeAll() {
        for task in tasks.values { task.cancel() }
        try? FileManager.default.removeItem(at: paths.root)
        for component in CTCatalog.all { statuses[component.id] = .notInstalled }
    }

    /// What the whole folder takes on disk, in bytes.
    nonisolated func diskUsage() -> Int64 {
        let keys: Set<URLResourceKey> = [.totalFileAllocatedSizeKey, .isRegularFileKey]
        guard let walker = FileManager.default.enumerator(at: paths.root, includingPropertiesForKeys: Array(keys)) else { return 0 }
        var total: Int64 = 0
        for case let url as URL in walker {
            let values = try? url.resourceValues(forKeys: keys)
            if values?.isRegularFile == true { total += Int64(values?.totalFileAllocatedSize ?? 0) }
        }
        return total
    }

    nonisolated static func size(of url: URL) -> Int64? {
        (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value
    }
}

/// Downloads with URLSession, appending each chunk to the partial file as it arrives so nothing is lost if pm quits.
nonisolated final class CTURLSessionFetcher: CTFetching {
    func fetch(_ url: URL, into file: URL, progress: @escaping @Sendable (Int64) -> Void) async throws {
        let receiver = Receiver(file: file, progress: progress)
        let session = URLSession(configuration: .ephemeral, delegate: receiver, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: url)
        let existing = CTInstaller.size(of: file) ?? 0
        if existing > 0 { request.setValue("bytes=\(existing)-", forHTTPHeaderField: "Range") }
        let task = session.dataTask(with: request)
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                receiver.start(task, existing: existing, continuation: continuation)
            }
        } onCancel: {
            task.cancel()
        }
    }

    private final class Receiver: NSObject, URLSessionDataDelegate, @unchecked Sendable {
        let file: URL
        let progress: @Sendable (Int64) -> Void
        private var handle: FileHandle?
        private var received: Int64 = 0
        private var continuation: CheckedContinuation<Void, Error>?
        private let lock = NSLock()

        init(file: URL, progress: @escaping @Sendable (Int64) -> Void) {
            self.file = file
            self.progress = progress
        }

        func start(_ task: URLSessionDataTask, existing: Int64, continuation: CheckedContinuation<Void, Error>) {
            lock.withLock {
                self.continuation = continuation
                received = existing
            }
            task.resume()
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 200
            guard (200..<300).contains(code) else {
                finish(CTInstallError.http(code))
                completionHandler(.cancel)
                return
            }
            do {
                // 206: the server sent the rest; 200: it ignored the range, so start again.
                if code != 206 || !FileManager.default.fileExists(atPath: file.path) {
                    FileManager.default.createFile(atPath: file.path, contents: nil)
                    lock.withLock { received = 0 }
                }
                let handle = try FileHandle(forWritingTo: file)
                try handle.seekToEnd()
                lock.withLock { self.handle = handle }
                completionHandler(.allow)
            } catch {
                finish(error)
                completionHandler(.cancel)
            }
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            let total: Int64? = lock.withLock {
                guard let handle else { return nil }
                do { try handle.write(contentsOf: data) } catch { return nil }
                received += Int64(data.count)
                return received
            }
            if let total { progress(total) }
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            finish(error)
        }

        private func finish(_ error: Error?) {
            let continuation: CheckedContinuation<Void, Error>? = lock.withLock {
                try? handle?.close()
                handle = nil
                defer { self.continuation = nil }
                return self.continuation
            }
            if let error { continuation?.resume(throwing: error) } else { continuation?.resume() }
        }
    }
}
#endif
