import Foundation
import SDCUpdate

// Updating pm (SDCUpdate draws and drives it). The Mac asks `sdc-update`, which pulls pm's checkout and runs `make update-mac`. A phone
// or iPad cannot reach the Mac's helper, so it asks the server, and pm agent on the Mac runs `make install-iphone` from the repository
// set in Settings (`pm_repo`); without one the release is opened.

extension AppSession {
    func makeUpdater() -> AppUpdater {
        var backend: (any UpdateBackend)?
        // The test build is never offered an update (installing one would replace the live app), and tests ask nobody.
        if !AppEnvironment.isTest && !AppEnvironment.isUnitTest {
            #if os(macOS)
            backend = HelperBackend()
            #else
            backend = ServerUpdateBackend(session: self)
            #endif
        }
        return AppUpdater(name: "PM", backend: backend, running: BuildStatus.running, branch: BuildStatus.branch)
    }

    /// Whether an update installs from the checkout (else a tap opens the release).
    var updatesFromRepo: Bool {
        #if os(macOS)
        true
        #else
        updateRepo != nil
        #endif
    }

    /// Reads where pm's repository is (it changes only in Settings, which sets it here too).
    func loadUpdateRepo() async {
        guard !updateRepoLoaded else { return }
        updateRepoLoaded = true
        if let setting: AgentAppSetting = try? await get("/settings") {
            updateRepo = AppSession.repoPath(setting.pmRepo)
        } else {
            updateRepoLoaded = false
        }
    }

    /// A saved folder, or nil for none.
    nonisolated static func repoPath(_ saved: String?) -> String? {
        guard let path = saved?.trimmingCharacters(in: .whitespacesAndNewlines), !path.isEmpty else { return nil }
        return path
    }

    enum UpdateEnd: Equatable {
        case switchFrom(String)
        case ended(Bool, String)
    }

    /// The step a running update last reported, or nil before it has (an older pm agent never does).
    nonisolated static func step(of state: LaunchState) -> UpdateProgress? {
        guard let last = state.progress?.last, let text = last.text, let fraction = last.fraction else { return nil }
        return UpdateProgress(fraction: fraction, text: text)
    }

    /// How a launch's state reads as an update's end, or nil while it runs.
    nonisolated static func end(of state: LaunchState) -> UpdateEnd? {
        switch state.status {
        case "done":
            if state.output?.state == "needs_switch" { return .switchFrom(state.output?.branch ?? "another branch") }
            return .ended(true, state.message ?? "Updated.")
        case "failed": return .ended(false, state.message ?? "The update failed.")
        case "expired": return .ended(false, "The Mac helper did not pick the update up. Is it running?")
        default: return nil
        }
    }
}

#if !os(macOS)
/// The server's queue, which pm agent on the Mac takes.
@MainActor final class ServerUpdateBackend: UpdateBackend {
    private weak var session: AppSession?

    init(session: AppSession) { self.session = session }

    func check(running: String) async throws -> CheckResult {
        guard let session else { throw CancellationError() }
        let found: ReleaseCheck = try await session.client().send("POST", "/release/check")
        if found.latestRelease == nil, found.ok == false { throw UpdateError("Could not read the newest release from GitHub. Try again in a moment.") }
        return .latest(found.latestRelease?.release)
    }

    func update(running: String, switchBranch: Bool, progress: @escaping @MainActor @Sendable (UpdateProgress) -> Void) async throws -> UpdateOutcome {
        guard let session else { throw CancellationError() }
        await session.loadUpdateRepo()
        guard session.updateRepo != nil else {
            guard let link = session.updater.status.installable?.link else { throw UpdateError("Set your pm repository in Settings to update from it.") }
            Platform.open(link)
            return .updated("Opened the release on GitHub.")
        }
        var body: [String: JSONValue] = ["target": .string("iphone")]
        if switchBranch { body["switch"] = .bool(true) }
        let queued: QueuedUpdate = try await session.client().send("POST", "/updates", body: body)
        // A build takes minutes; an app that was replaced never sees the end.
        for _ in 0..<900 {
            try await Task.sleep(for: .seconds(2))
            let state: LaunchState = try await session.get("/launches/\(queued.id)")
            switch AppSession.end(of: state) {
            case .switchFrom(let branch): return .needsSwitch(branch: branch, defaultBranch: "main")
            case .ended(true, let text): return .updated(text)
            case .ended(false, let text): throw UpdateError(text)
            case nil: if let step = AppSession.step(of: state) { progress(step) }
            }
        }
        throw UpdateError("The update is still running. See what the Mac helper says in its log.")
    }
}
#endif
