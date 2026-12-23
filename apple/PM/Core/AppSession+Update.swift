import Foundation

// "Update available": with pm's repository set in Settings (`pm_repo`), tapping it has pm agent on the Mac check out main, pull and run
// `make install-mac` (from the Mac app) or `make install-iphone` (from an iPhone or iPad). Without one it opens the release, as before.
// The agent does it, not the app: it has the repository and the tools, and it goes on running while the Mac app is replaced.

/// A step of something that takes a while, and how much of the whole is done (0 to 1).
nonisolated struct StepProgress: Equatable, Sendable {
    var fraction: Double
    var text: String

    static let starting = StepProgress(fraction: 0, text: "Starting…")
}

extension AppSession {
    /// Where an update installs, as `POST /updates` names it.
    nonisolated static var updateTarget: String {
        #if os(macOS)
        "mac"
        #else
        "iphone"
        #endif
    }

    /// What the banner says while an update runs.
    nonisolated static var updatingText: String {
        #if os(macOS)
        "Updating PM from your repository… the app restarts when it is installed."
        #else
        "Updating PM on your iPhone from your Mac… the app closes when it is installed. Open it again after."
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

    /// Whether tapping "Update available" updates from the repository (else it opens the release).
    var updatesFromRepo: Bool { updateRepo != nil }

    /// The question an update asks when pm's repository is on another branch, answered by the alert (`updateSwitchAlert()`).
    func askToSwitch(from branch: String) async -> Bool {
        answerUpdateSwitch(false)
        return await withCheckedContinuation { continuation in
            updateSwitch = UpdateSwitchAsk(branch: branch, answer: continuation)
        }
    }

    func answerUpdateSwitch(_ yes: Bool) {
        guard let ask = updateSwitch else { return }
        updateSwitch = nil
        ask.answer.resume(returning: yes)
    }

    /// What a click on the build's own number does ("Release 2026.12.092"): has the server read GitHub for the newest release now rather
    /// than at its next five-minute read, then says what it found. A newer one turns the line into "Update available" at once.
    func checkForUpdate() async {
        guard !AppEnvironment.isTest, !checkingForUpdate, !updating else { return }
        checkingForUpdate = true
        defer { checkingForUpdate = false }
        do {
            let found: ReleaseCheck = try await client().send("POST", "/release/check")
            apply(latestRelease: found.latestRelease)
            await loadUpdateRepo()
            let result = BuildStatus.checkResult(running: BuildStatus.running, latest: found.latestRelease, ok: found.ok ?? true)
            let action = buildStatus.installable.map { _ in BannerAction(label: updatesFromRepo ? "Update" : "Open") { Task { await self.installUpdate() } } }
            show(result.kind, result.text, action: action)
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// What tapping "Update available" does: updates from the repository when there is one, else opens the release.
    func installUpdate() async {
        guard let release = buildStatus.installable, !updating else { return }
        guard updateRepo != nil else {
            if let link = release.link { Platform.open(link) }
            return
        }
        updating = true
        defer { updating = false; updateProgress = nil }
        var switching = false
        while true {
            do {
                var body: [String: JSONValue] = ["target": .string(Self.updateTarget)]
                if switching { body["switch"] = .bool(true) }
                let queued: QueuedUpdate = try await client().send("POST", "/updates", body: body)
                updateProgress = .starting
                show(.progress, Self.updatingText, seconds: 1800, isUpdate: true)
                switch try await finish(update: queued.id) {
                case .switchFrom(let branch):
                    updateProgress = nil
                    guard await askToSwitch(from: branch) else {
                        banner = nil
                        return
                    }
                    switching = true
                case .ended(let ok, let text):
                    show(ok ? .success : .failure, text)
                    return
                }
            } catch is CancellationError {
                return
            } catch {
                show(.failure, error.localizedDescription)
                return
            }
        }
    }

    enum UpdateEnd: Equatable {
        case switchFrom(String)
        case ended(Bool, String)
    }

    /// Waits for pm agent to end the update (a build takes minutes; an app that was replaced never sees the end).
    private func finish(update id: Int) async throws -> UpdateEnd {
        for _ in 0..<900 {
            try await Task.sleep(for: .seconds(2))
            let state: LaunchState = try await get("/launches/\(id)")
            if let end = Self.end(of: state) { return end }
            if let step = Self.step(of: state) { updateProgress = step }
        }
        return .ended(false, "The update is still running. See what pm agent says in its log.")
    }

    /// The step a running update last reported, or nil before it has (an older pm agent never does).
    nonisolated static func step(of state: LaunchState) -> StepProgress? {
        guard let last = state.progress?.last, let text = last.text, let fraction = last.fraction else { return nil }
        return StepProgress(fraction: min(max(fraction, 0), 1), text: text)
    }

    /// How a launch's state reads as an update's end, or nil while it runs.
    nonisolated static func end(of state: LaunchState) -> UpdateEnd? {
        switch state.status {
        case "done":
            if state.output?.state == "needs_switch" { return .switchFrom(state.output?.branch ?? "another branch") }
            return .ended(true, state.message ?? "Updated.")
        case "failed": return .ended(false, state.message ?? "The update failed.")
        case "expired": return .ended(false, "pm agent did not pick the update up. Is it running?")
        default: return nil
        }
    }
}
