import SDCUpdate
import Foundation
import Observation

/// A value for a JSON body, for the few calls that need an explicit null (clearing a planned day).
nonisolated enum JSONValue: Encodable, Equatable, Sendable {
    case string(String)
    case bool(Bool)
    case int(Int)
    case double(Double)
    case array([JSONValue])
    case object([String: JSONValue])
    case null

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .int(let value): try container.encode(value)
        case .double(let value): try container.encode(value)
        case .array(let values): try container.encode(values)
        case .object(let values): try container.encode(values)
        case .null: try container.encodeNil()
        }
    }
}

nonisolated struct LaunchBody: Encodable, Sendable {
    var taskId: Int?
    var projectId: Int?
    var action: String
    var newThread: Bool
    /// `fix_ci` or `address_review`: send the agent back to the task's pull request (the server writes the prompt).
    var followup: String?
    /// Which of the project's folders, when it has more than one.
    var repo: String?
    /// A comment of the task the agent starts from (always in a new thread): it goes in the agent's prompt.
    var comment: LaunchComment?
}

/// An existing agent thread to connect to a task, by its id or its link.
nonisolated struct ConnectThreadBody: Encodable, Sendable {
    var thread: String
}

/// A message for an agent thread that is open on a task (the `message` launch).
nonisolated struct ThreadMessageBody: Encodable, Sendable {
    var action = "message"
    var taskId: Int
    var threadId: String
    var text: String
    /// Set to keep the launch open until the agent has replied.
    var wait: Bool?
}

/// A request to read the last message an agent sent in a thread (the `read-thread` launch): pm agent reads it from T3 Code when asked.
nonisolated struct ThreadReadBody: Encodable, Sendable {
    var action = "read-thread"
    var taskId: Int
    var threadId: String
}

/// What an agent said, for the sheet that shows it: its reply to a message that waited for it, or (`isLast`) the last thing it said in a
/// thread, read on demand, which is `loading` until pm agent has read it and has an `error` when it could not.
struct ThreadReply: Identifiable {
    let id = UUID()
    var text: String
    /// `completed`, or `waiting` when the agent ended on a question for you.
    var status: String?
    /// The thread's name, when known.
    var label: String?
    var link: String?
    var isLast = false
    var loading = false
    var error: String?
}

nonisolated struct RerunResult: Decodable, Sendable {
    var rerun: Int
    var message: String
}

/// How one source went in a sync (`POST /sync`).
nonisolated struct SyncOutcome: Decodable, Sendable {
    var ok: Bool
    var message: String?
}

nonisolated struct FollowUpPrompt: Decodable, Sendable {
    var prompt: String
}

/// How a message to an agent thread went: `queued` is one `pm agent` has not taken yet.
enum ThreadSend: Equatable { case sent, queued, failed }

/// An answer to an agent's question: which question, what was said, and where it is.
struct SentAnswer: Equatable {
    enum State: Equatable { case sending, sent, queued }
    var question: TaskThread.Question
    var text: String
    var state: State
}

/// A short message shown over the window: what a launch or a change did.
struct Banner: Identifiable, Equatable {
    /// `progress` is for something still going on (starting, syncing, waiting), `success` for what is done or created.
    enum Kind { case progress, success, failure }
    let id = UUID()
    var kind: Kind
    var text: String
    /// A button in the banner, such as "Open" after a task is made. Tapping it also dismisses the banner.
    var action: BannerAction?

    static func == (lhs: Banner, rhs: Banner) -> Bool { lhs.id == rhs.id }
}

struct BannerAction {
    var label: String
    var perform: @MainActor () -> Void
}

/// A launch asking which of a project's folders to start in.
struct RepoChoice: Identifiable {
    let id = UUID()
    var repos: [String]
    /// "an agent", "terminal" or "editor".
    var action: String
    var answer: CheckedContinuation<String?, Never>
}

/// The app's one shared state: the connection, the API client, what the sidebar and menu bar show, and the writes every screen
/// shares (changing a task, launching one). Screens load their own data and reload when `revision` changes.
@Observable
final class AppSession {
    var connection: Connection {
        didSet {
            guard connection != oldValue else { return }
            connection.save()
            api = APIClient(connection: connection)
            pulseVersion = nil
            didChangeData()
        }
    }
    private(set) var api: APIClient?
    private(set) var revision = 0
    private(set) var overview: Overview?
    private(set) var overviewError: String?
    /// What Today lists, the open pull requests (those that need something done first) and today's plan: read with the overview.
    var todayTasks: [PMTask] = []
    var pullRequests: [PMTask] = []
    /// What needs you now (what Needs Me lists), read with the rest: the sidebar shows the page, with the count, only while there is something.
    var attention = Attention.empty {
        didSet { AppBadge.apply(count: attention.count) }
    }
    /// The answers sent to agents' questions from here, by thread row, so a card closed or skipped while its answer is on the way does not come
    /// back asking again (SDC-306).
    var sentAnswers: [Int: SentAnswer] = [:]
    /// Decide's recommendations asked for here, by card and its state (SDC-335).
    @ObservationIgnored var recommendationAsks: [String: Task<Recommendation?, Never>] = [:]
    /// What each connected Google account is used for, by you: its calendars and its email (`google_accounts` in the preferences).
    var googleAccounts: [GoogleAccountUse] = []
    /// Whether Needs Me includes your Gmail inbox: any account's email is on.
    var includeEmail: Bool { googleAccounts.contains { $0.email } }
    var attentionTasks: [PMTask] { attention.tasks }
    var needsAttention: Bool { attention.count > 0 }
    /// The tasks waiting on someone else, with their follow-up days, kept for the launcher's follow-up line.
    var waitingTasks: [PMTask] = []
    var todayPlan: [PlanBlock] = []
    /// The overbooked days and weeks coming up, read with the rest for the launcher and anything else that wants to say so without asking again.
    var overbooked: [CapacityWarning] = []
    /// Claude's usage limits as the last reading says, kept so the launcher can say when one is nearly used up.
    var usageLimits: UsageLimits?
    /// Every client's retainer as the last read of Biz says (when the Retainers page or the launcher asked), for the launcher's line about the ones behind pace.
    var retainers: [RetainerItem]?
    var retainersLoadedAt: Date?
    /// The server turned the app away: sign in (Settings, or the sign-in page that replaces the window).
    private(set) var needsSignIn = false
    /// Whether this build is in step with the server, from the pulse (see `UpdateStatus`).
    private(set) var updateStatus = UpdateStatus.current
    /// The server only reads from the sources: a change in pm is kept, but never sent to GitHub, ClickUp, Linear or Google.
    private(set) var sourcesReadOnly = false
    /// The server holds made-up demo data, not anyone's real work.
    private(set) var demoData = false
    /// Who is signed in, when the server said.
    private(set) var email: String? = UserDefaults.standard.string(forKey: "signedInEmail")
    var banner: Banner?
    /// Where pm's own repository is on the Mac (`pm_repo` in `GET /settings`), which "Update available" installs from through pm agent. Nil
    /// until one is set in Settings, and then the release is opened instead. Read when this build is found to be behind.
    var updateRepo: String?
    var updateRepoLoaded = false
    /// Where this build stands against the newest release, and the update that is running.
    @ObservationIgnored private(set) lazy var updater = makeUpdater()
    /// Select mode on a task list: which tasks are ticked, for the rows and the bar that changes them together.
    let bulk = BulkSelection()
    /// A launch waiting to be told which of a project's folders to use; the app shows the question.
    var repoChoice: RepoChoice?
    /// What an agent replied to a message that waited for it; the app shows it in a sheet.
    var threadReply: ThreadReply?
    /// A task whose due date is being picked; the app shows the day chooser.
    var dueDateTask: PMTask?
    /// A task being marked waiting (who, and the day to follow up); the app shows the sheet.
    var waitingTask: PMTask?
    /// Decision mode (SDC-241) is open: Needs Me one item at a time, in a sheet over whatever page it was asked from.
    var deciding = false
    /// The Mac's floating Decide window is up: what it asks (a repository, a picture) shows there, not in pm's window too.
    var decidingInPanel = false
    /// The task whose "Snooze until…" day is being picked.
    var snoozeTask: PMTask?
    /// A task a subtask is being made under (the New task form, asked for its title), and one being made a subtask of another (the parent is chosen); the app shows the sheets.
    var subtaskParent: PMTask?
    var parentChoiceTask: PMTask?
    /// A task whose title is being edited (Edit title…, in its menu); the app shows the sheet.
    var titleTask: PMTask?
    /// A task made in pm whose labels, assignees and blockers are being edited (in its menu); the app shows the sheet.
    var detailsTask: PMTask?
    /// A task a note is being started for (New note…, in its menu); the app shows the sheet.
    var noteTask: PMTask?
    /// A task waiting for its delete to be confirmed; the app shows the question.
    var deleteRequest: PMTask?
    /// What a task's row shows, as the person chose (Settings → Appearance → Tasks → Preview); read with the overview.
    var taskPreview = TaskPreview()
    /// The Tasks page's saved views, kept for the person at the server (read with the preferences, listed on Tasks and in the launcher).
    var savedViews: [SavedTaskView] = []
    /// The projects, for the menu that moves a task to another one.
    private(set) var projects: [Project] = []
    /// A sync is running, so the sidebar shows it in progress and a second one is not started.
    private(set) var isSyncing = false
    /// The last version the server's pulse gave, to tell when something changed that this app did not do itself.
    private var pulseVersion: String?

    init(connection: Connection = .initial()) {
        self.connection = connection
        api = APIClient(connection: connection)
    }

    var agentOnline: Bool { overview?.agent.online ?? false }
    /// What to say while the agent on the Mac is not there.
    var agentOfflineLine: String { overview?.agent.standingBy.map { "Mac offline, AI on \($0)" } ?? "Mac helper offline" }
    /// When the sources were last read: the latest finish among them, as the overview reports it.
    var lastSynced: Date? { overview?.sync.compactMap { $0.finishedAt.flatMap(ISO8601DateFormatter.moment) }.max() }

    /// Every screen reloads after this.
    func didChangeData() {
        revision += 1
    }

    func client() throws -> APIClient {
        guard let api else { throw APIError.offline(connection.url) }
        return api
    }

    func get<T: Decodable & Sendable>(_ path: String, query: [String: String] = [:]) async throws -> T {
        try await client().get(path, query: query)
    }

    /// Keeps the Tasks page's views (the whole list, as the server replaces it) and shows what it saved; a failure says so and keeps the old list.
    func saveViews(_ views: [SavedTaskView]) async -> Bool {
        do {
            let saved: TaskPreviewPreferences = try await client().send("PATCH", "/preferences", body: ["saved_views": views])
            if let kept = saved.savedViews { savedViews = kept }
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    func renameView(_ id: String, to name: String) async -> Bool {
        await saveViews(savedViews.map { view in
            var view = view
            if view.id == id { view.name = name }
            return view
        })
    }

    func deleteView(_ view: SavedTaskView) async {
        if await saveViews(savedViews.filter { $0.id != view.id }) { show(.success, "Deleted \(view.name)") }
    }

    func loadOverview() async {
        do {
            // The overview, the projects, the preferences and what needs attention are asked for together, not one after another: on a
            // phone each round trip is most of what a refresh costs, and one happens at launch and on every change.
            async let found: Overview = get("/overview")
            async let foundProjects: [Project]? = try? get("/projects")
            async let saved: TaskPreviewPreferences? = try? get("/preferences")
            async let attention: Void = loadAttention()
            overview = try await found
            overviewError = nil
            needsSignIn = false
            if let foundProjects = await foundProjects { projects = foundProjects }
            if let saved = await saved {
                taskPreview = saved.preview
                if let views = saved.savedViews { savedViews = views }
                googleAccounts = saved.googleAccounts ?? []
            }
            await attention
            refreshWidget()
        } catch {
            overviewError = error.localizedDescription
            if case APIError.unauthorized = error {
                needsSignIn = true
                // No longer yours to count, on the page or on the icon.
                self.attention = .empty
            }
            #if !os(macOS)
            // An iPhone cannot reach a local stack, so a server that does not answer and a sign-in that was never made lead to the
            // sign-in page, where the address can be changed.
            if case APIError.offline = error, connection.oauth == nil { needsSignIn = true }
            #endif
        }
    }

    // MARK: Keeping up

    /// How often the open app asks the server whether anything changed when the server cannot hold the question (an older one).
    static let pulseSeconds = 4
    /// How long the server may hold the question before answering that nothing changed (kept under the request's 30 s timeout).
    static let pulseWaitSeconds = 20

    /// While the app is on screen, asks the server whether anything changed and reloads every screen when it did, so a task changed
    /// on the web, by a webhook or by a sync shows up at once. A server that holds the question until something changes answers it
    /// then (and every 20 seconds at most); an older one is asked every few seconds. Saying it is on screen also makes the server
    /// refresh the sources more often and `pm agent` work faster. Does nothing while the app is in the background; the first
    /// check after coming back reads again if anything changed meanwhile.
    func watchChanges(active: Bool) async {
        guard active else { return }
        while !Task.isCancelled {
            if await checkPulse() != .held {
                try? await Task.sleep(for: .seconds(Self.pulseSeconds))
            }
        }
    }

    /// How a check of the pulse went: the server held the question and answered, or it answered at once (or not at all).
    enum PulseCheck { case held, immediate }

    @discardableResult
    func checkPulse() async -> PulseCheck {
        // With a version to compare to, the server may hold the answer until it moves.
        var query = ["viewing": "1"]
        if let pulseVersion {
            query["since"] = pulseVersion
            query["wait"] = String(Self.pulseWaitSeconds)
        }
        guard !needsSignIn, let pulse: Pulse = try? await get("/pulse", query: query) else { return .immediate }
        let moved = Pulse.moved(from: pulseVersion, to: pulse.version)
        pulseVersion = pulse.version
        // Said once each time it gets worse (and not again until it has changed), as a banner that can be dismissed.
        if pulse.updateStatus != updateStatus, let message = pulse.updateStatus.message {
            banner = Banner(kind: pulse.updateStatus == .required ? .failure : .progress, text: message)
        }
        updateStatus = pulse.updateStatus
        sourcesReadOnly = pulse.sourcesReadOnly ?? false
        demoData = pulse.demoData ?? false
        // The test build is never offered an update: installing one would replace the live app, not this one.
        apply(latestRelease: pulse.latestRelease)
        if moved { didChangeData() }
        return pulse.longPoll == true && query["since"] != nil ? .held : .immediate
    }

    /// The newest release a pulse reported. The Mac hears of releases from sdc-update, which reads the checkout's own remote.
    func apply(latestRelease: LatestRelease?) {
        #if !os(macOS)
        guard !AppEnvironment.isTest else { return }
        updater.found(latestRelease?.release)
        if updater.status.installable != nil && !updateRepoLoaded { Task { await loadUpdateRepo() } }
        #endif
    }

    // MARK: Signing in

    /// Signs in through the web page (authorization code with PKCE) in a secure browser sheet, so saved passwords, passkeys and
    /// two-factor work as on the web. `authenticate` shows the sheet and returns the address it was sent back to.
    func signIn(server: String, authenticate: @escaping @Sendable (URL) async throws -> URL) async throws {
        guard let api = Connection(url: server, token: "").apiURL else { throw APIError.offline(server) }
        let root = api.deletingLastPathComponent()
        let endpoints = try await OAuth.discover(api: root)
        let clientId = try await OAuth.register(endpoints: endpoints, name: "pm on \(Platform.deviceName)")
        let verifier = OAuth.makeVerifier()
        let state = OAuth.makeState()
        guard let url = OAuth.authorizationURL(endpoints: endpoints, clientId: clientId, challenge: OAuth.challenge(for: verifier), state: state) else {
            throw APIError.badResponse
        }
        let callback = try await authenticate(url)
        let code = try OAuth.callbackCode(from: callback, expectedState: state)
        let tokens = try await OAuth.exchange(code: code, verifier: verifier, clientId: clientId, endpoints: endpoints)
        Keychain.saveTokens(tokens)
        email = await OAuth.email(endpoints: endpoints, accessToken: tokens.accessToken)
        UserDefaults.standard.set(email, forKey: "signedInEmail")
        needsSignIn = false
        var next = connection
        next.url = server
        next.oauth = tokens
        connection = next
        await loadOverview()
    }

    /// Ends this app's sign-in on the server and forgets it here.
    func signOut() async {
        // This device stops being pushed to (needs the sign-in that is about to end).
        await PushRegistration.shared.forget(session: self)
        if let tokens = connection.oauth { await OAuth.revoke(tokens) }
        Keychain.deleteTokens()
        UserDefaults.standard.removeObject(forKey: "signedInEmail")
        email = nil
        attention = .empty
        var next = connection
        next.oauth = nil
        connection = next
        await loadOverview()
    }

    func show(_ kind: Banner.Kind, _ text: String, action: BannerAction? = nil, seconds: Double? = nil) {
        let banner = Banner(kind: kind, text: text, action: action)
        self.banner = banner
        Task {
            // Long enough to reach for the button when there is one.
            try? await Task.sleep(for: .seconds(seconds ?? (kind == .failure || action != nil ? 8 : 4)))
            if self.banner?.id == banner.id { self.banner = nil }
        }
    }

    // MARK: Changing tasks

    /// `status`, `dueDate` (a day, or `.some(nil)` to remove it), `priority` (urgent, high, medium, low or none), `body` (the description as Markdown, or `.some(nil)` to clear it) and
    /// `project` (an id: moves a pm or Linear task there) and `parent` (an id: makes it a subtask of that task) change a task at its source. `focus` and `plannedFor` are pm's own.
    @discardableResult
    /// Deletes the task at its source (a GitHub issue is closed as not planned instead) and says what happened. Whether it went through.
    func delete(_ task: PMTask) async -> Bool {
        do {
            let result: TaskDeleted = try await client().send("DELETE", "/tasks/\(task.id)")
            didChangeData()
            show(.success, result.message)
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    func update(_ task: PMTask, status: String? = nil, focus: Bool? = nil, plannedFor: String?? = nil, dueDate: String?? = nil, priority: String? = nil, title: String? = nil, body: String?? = nil, project: Int? = nil, parent: Int? = nil, waitingOn: String?? = nil, followUpOn: String?? = nil, waitAgain: Bool = false, snooze: String?? = nil, snoozeAt: String? = nil, estimateMinutes: Int?? = nil) async -> PMTask? {
        let payload = Self.changeBody(status: status, focus: focus, plannedFor: plannedFor, dueDate: dueDate, priority: priority, title: title, body: body, project: project, parent: parent, waitingOn: waitingOn, followUpOn: followUpOn, waitAgain: waitAgain, snooze: snooze, snoozeAt: snoozeAt, estimateMinutes: estimateMinutes)
        do {
            let updated: PMTask = try await client().send("PATCH", "/tasks/\(task.id)", body: payload)
            didChangeData()
            if let problem = Self.notKept(title: title, body: body, project: project, answer: updated) {
                show(.failure, problem)
                return nil
            }
            // A move or a new description says what it did; the quick changes (done, focus, a day) speak for themselves.
            // Marking a task waiting or in review says where it went (the source's own status, or pm only).
            if let message = updated.message, project != nil || parent != nil || title != nil || body != .none || Self.holdStatuses.contains(status ?? "") { show(.success, message) }
            return updated
        } catch {
            show(.failure, error.localizedDescription)
            return nil
        }
    }

    /// Saves a task's repeat and scheduled agent (neither removes its schedule).
    func setSchedule(_ task: PMTask, _ body: ScheduleBody) async -> PMTask? {
        do {
            let updated: PMTask = try await client().send("PUT", "/tasks/\(task.id)/schedule", body: body)
            didChangeData()
            return updated
        } catch {
            show(.failure, error.localizedDescription)
            return nil
        }
    }

    /// Marks a task done from its own page, then leaves it for Today with a message saying so (and Undo).
    func markDone(_ task: PMTask, leaving router: AppRouter) async {
        guard let updated = await update(task, status: "done") else { return }
        router.selectedTaskID = nil
        router.show(.today)
        show(.success, updated.message ?? "Marked \(task.title) done", action: BannerAction(label: "Undo") { Task { _ = await self.update(task, status: "open") } })
    }

    /// The reply to a waiting task was dealt with: back to work (the same as Back to work).
    @discardableResult func handled(_ task: PMTask) async -> Bool {
        await update(task, status: "in_progress") != nil
    }

    /// The reply was read and the wait goes on: still waiting, to follow up in `days` days; the reply stops being new.
    @discardableResult func waitAgain(_ task: PMTask, days: Int) async -> Bool {
        await waitAgain(task, until: Day.adding(days, to: Day.today()))
    }

    /// Sets the task aside until `day`, or the moment `at` on it (nil wakes it now). pm only: nothing changes at the source, and the banner says so.
    @discardableResult func snooze(_ task: PMTask, until day: String?, at moment: String? = nil) async -> Bool {
        guard await update(task, snooze: .some(day), snoozeAt: moment) != nil else { return false }
        if let day { show(.success, "Snoozed until \(SnoozeChoice.text(day: day, moment: moment)). Only in pm: nothing changed in \(task.sourceName).") } else { show(.success, "Woke \(task.title)") }
        return true
    }

    /// Snoozes until a time offered by the menus (`SnoozeChoice`), or a moment you picked.
    @discardableResult func snooze(_ task: PMTask, to choice: SnoozeChoice) async -> Bool {
        await snooze(task, until: choice.day, at: choice.moment)
    }

    /// Says you have seen that someone assigned this task to you: it stops being listed as new.
    @discardableResult func markAssignmentSeen(_ task: PMTask) async -> Bool {
        do {
            let _: PMTask = try await client().send("PATCH", "/tasks/\(task.id)", body: ["assignment_seen": true])
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// What went wrong when the server answered a change without making it: a server that does not know a field leaves it alone
    /// and answers as if nothing was asked, so a description or a move that did not take is noticed here.
    nonisolated static func notKept(title: String? = nil, body: String??, project: Int?, answer: PMTask) -> String? {
        if let title, answer.title != title { return "Title not saved. The server may be out of date." }
        if let body {
            let clean = { (text: String?) in (text ?? "").replacingOccurrences(of: "\r\n", with: "\n") }
            let sent = clean(body)
            let expected = sent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : sent
            if clean(answer.body) != expected { return "Description not saved. The server may be out of date." }
        }
        if let project, answer.projectId != project { return "Not moved. The server may be out of date." }
        return nil
    }

    /// The statuses that mark a task rather than move it: with someone else, or being checked.
    nonisolated static let holdStatuses = ["waiting", "in_review"]

    /// The JSON a task change sends: only what is being changed, with `.some(nil)` sent as null.
    nonisolated static func changeBody(status: String? = nil, focus: Bool? = nil, plannedFor: String?? = nil, dueDate: String?? = nil, priority: String? = nil, title: String? = nil, body: String?? = nil, project: Int? = nil, parent: Int? = nil, waitingOn: String?? = nil, followUpOn: String?? = nil, waitAgain: Bool = false, snooze: String?? = nil, snoozeAt: String? = nil, estimateMinutes: Int?? = nil) -> [String: JSONValue] {
        var payload: [String: JSONValue] = [:]
        if let snooze { payload["snooze"] = snooze.map(JSONValue.string) ?? .null }
        if let snoozeAt, snooze != nil { payload["snooze_at"] = .string(snoozeAt) }
        if waitAgain { payload["wait_again"] = .bool(true) }
        if let waitingOn { payload["waiting_on"] = waitingOn.map(JSONValue.string) ?? .null }
        if let followUpOn { payload["follow_up_on"] = followUpOn.map(JSONValue.string) ?? .null }
        if let status { payload["status"] = .string(status) }
        if let focus { payload["focus"] = .bool(focus) }
        if let plannedFor { payload["planned_for"] = plannedFor.map(JSONValue.string) ?? .null }
        if let dueDate { payload["due_date"] = dueDate.map(JSONValue.string) ?? .null }
        if let priority { payload["priority"] = .string(priority) }
        if let title { payload["title"] = .string(title) }
        if let body { payload["body"] = body.map(JSONValue.string) ?? .null }
        if let project { payload["project"] = .int(project) }
        if let parent { payload["parent_id"] = .int(parent) }
        if let estimateMinutes { payload["estimate_minutes"] = estimateMinutes.map(JSONValue.int) ?? .null }
        return payload
    }

    // MARK: Launching

    static let launchNames = ["agent": "an agent", "terminal": "terminal", "editor": "editor"]

    /// Queues a launch for `pm agent` on this Mac and follows it for a while, so the banner says whether it worked.
    /// A project with several folders asks which to use (`projectRepos` for a project launch; a task brings its own), except to
    /// switch to a T3 Code thread that is already open, which pm finds in whichever folder it is. The `agent` action starts in the
    /// project's app, else the one chosen in Settings (T3 Code, Claude Code or Codex). A task just made is not a `PMTask` here yet:
    /// give its `taskId` and the project's folders as `projectRepos`.
    /// With a `comment` of the task (the AI's answer to a research, say) the agent starts from it, in a new thread of the task.
    func launch(task: PMTask? = nil, taskId: Int? = nil, projectId: Int? = nil, projectRepos: [String]? = nil, action: String = "agent", newThread: Bool = false, followup: String? = nil, comment: LaunchComment? = nil) async {
        let name = Self.launchNames[action] ?? action
        var repo: String?
        let repos = projectRepos ?? task?.projectRepos ?? []
        let newThread = newThread || comment != nil
        let reopens = action == "agent" && !newThread && followup == nil && task?.threadStatus != nil
        if repos.count > 1 && !reopens {
            guard let chosen = await chooseRepo(repos, action: name) else { return }
            repo = chosen
        }
        show(.progress, "Starting \(name)…")
        do {
            var body = LaunchBody(taskId: task?.id ?? taskId, projectId: projectId ?? task?.projectId, action: action, newThread: newThread, followup: followup, repo: repo, comment: comment)
            let queued: LaunchResult
            do {
                queued = try await client().send("POST", "/launches", body: body)
            } catch {
                // Sent without a folder because a T3 Code thread might be open; the project's app was another one, so a folder is needed.
                guard reopens, repos.count > 1, error.localizedDescription.contains("choose which one"), let chosen = await chooseRepo(repos, action: name) else { throw error }
                body.repo = chosen
                queued = try await client().send("POST", "/launches", body: body)
            }
            // An agent started for a task that was not started also started the task: lists and pages show it.
            if queued.message != nil { didChangeData() }
            guard queued.agent.online else {
                show(.failure, "Queued, but the Mac helper is not running. Run `pm agent install` on this Mac.")
                return
            }
            for _ in 0..<40 {
                try await Task.sleep(for: .seconds(1))
                let state: LaunchState = try await get("/launches/\(queued.launch.id)")
                switch state.status {
                case "done":
                    // A T3 Code thread comes with its link: one tap opens it in the app.
                    let thread = state.resultUrl.flatMap { $0.isEmpty ? nil : $0 }
                    show(.success, state.message ?? "Started \(name)", action: thread.map { link in BannerAction(label: "Open") { AgentLinks.open(link) } })
                    return
                case "failed", "expired": show(.failure, state.message ?? "Could not start \(name)"); return
                default: continue
                }
            }
            show(.progress, "Still waiting for the Mac helper.")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// Has the AI look into a task that is not code, on the web (`pm agent` runs it on this Mac, in no repository). It takes minutes, so this does not
    /// wait for it: the answer comes as a comment on the task, mentioning you, and the task moves to In Review.
    func research(task: PMTask) async { await research(taskId: task.id) }

    /// The same for a task just made, which is not a `PMTask` here yet.
    func research(taskId: Int) async {
        show(.progress, "Starting the research…")
        do {
            let queued: LaunchResult = try await client().send("POST", "/launches", body: LaunchBody(taskId: taskId, projectId: nil, action: "research", newThread: false, followup: nil, repo: nil))
            // Also when it did not start the task: the Agents section lists the run now.
            didChangeData()
            guard queued.agent.online else {
                show(.failure, "Queued, but the Mac helper is not running. Run `pm agent install` on this Mac.")
                return
            }
            show(.success, "The AI is researching this task. It will comment on it, mentioning you, and move it to In Review.")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// Has the AI do design work on a task in the design tools connected in Settings (`pm agent` runs it on this Mac). Like research it takes minutes:
    /// what it made comes as a comment on the task, mentioning you, and the task moves to In Review.
    func design(task: PMTask) async { await design(taskId: task.id) }

    /// The same for a task just made, which is not a `PMTask` here yet.
    func design(taskId: Int) async {
        show(.progress, "Starting the design work…")
        do {
            let queued: LaunchResult = try await client().send("POST", "/launches", body: LaunchBody(taskId: taskId, projectId: nil, action: "design", newThread: false, followup: nil, repo: nil))
            // Also when it did not start the task: the Agents section lists the run now.
            didChangeData()
            guard queued.agent.online else {
                show(.failure, "Queued, but the Mac helper is not running. Run `pm agent install` on this Mac.")
                return
            }
            show(.success, "The AI is designing for this task. It will comment on it, mentioning you, and move it to In Review.")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// Connects an agent thread that already exists in T3 Code (its id or link) to the task, so pm follows it as one it started. Whether it went through.
    func connectThread(taskId: Int, thread: String) async -> Bool {
        do {
            let added: ThreadConnected = try await client().send("POST", "/tasks/\(taskId)/threads", body: ConnectThreadBody(thread: thread))
            didChangeData()
            show(.success, added.message ?? "Connected the thread")
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Stops following a thread that was connected by hand (it stays in T3 Code).
    func disconnectThread(taskId: Int, thread: TaskThread) async {
        do {
            try await client().delete("/tasks/\(taskId)/threads/\(thread.id)")
            didChangeData()
            show(.success, "Disconnected the thread")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// Sends a message to an agent thread that is open on a task: pm agent hands it to T3 Code as typed. A busy thread takes it as its
    /// next turn, and one waiting on a question as the answer. With `waitForReply`, pm also waits for the agent to finish its turn and
    /// shows what it said (`threadReply`). `.queued` while `pm agent` has not taken it, `.failed` when it could not be sent.
    @discardableResult func sendThreadMessage(taskId: Int, threadId: String, text: String, waitForReply: Bool = false, label: String? = nil) async -> ThreadSend {
        show(.progress, "Sending the message…")
        do {
            let queued: LaunchResult = try await client().send("POST", "/launches", body: ThreadMessageBody(taskId: taskId, threadId: threadId, text: text, wait: waitForReply ? true : nil))
            guard queued.agent.online else {
                show(.failure, "Queued, but the Mac helper is not running. Run `pm agent install` on this Mac.")
                return .queued
            }
            if waitForReply {
                await followReply(queued.launch.id, label: label)
                return .sent
            }
            for _ in 0..<40 {
                try await Task.sleep(for: .seconds(1))
                let state: LaunchState = try await get("/launches/\(queued.launch.id)")
                switch state.status {
                case "done":
                    let thread = state.resultUrl.flatMap { $0.isEmpty ? nil : $0 }
                    show(.success, state.message ?? "Sent the message", action: thread.map { link in BannerAction(label: "Open") { AgentLinks.open(link) } })
                    return .sent
                case "failed", "expired": show(.failure, state.message ?? "Could not send the message"); return .failed
                default: continue
                }
            }
            show(.progress, "Still waiting for the Mac helper.")
            return .queued
        } catch {
            show(.failure, error.localizedDescription)
            return .failed
        }
    }

    /// Shows the last thing an agent said in a thread. pm agent reads it from T3 Code on this Mac when asked and pm shows it in `threadReply`
    /// and forgets it: nothing is kept. Works for a thread that is done too.
    func readLastMessage(taskId: Int, threadId: String, label: String? = nil, link: String? = nil) async {
        var reply = ThreadReply(text: "", label: label, link: link, isLast: true, loading: true)
        let mine = reply.id
        threadReply = reply
        // Closing the sheet drops the read: nothing is shown after that.
        func show(_ update: (inout ThreadReply) -> Void) {
            guard threadReply?.id == mine else { return }
            update(&reply)
            threadReply = reply
        }
        do {
            let queued: LaunchResult = try await client().send("POST", "/launches", body: ThreadReadBody(taskId: taskId, threadId: threadId))
            guard queued.agent.online else {
                show { $0.loading = false; $0.error = "The Mac helper is not running. Run `pm agent install` on this Mac, then try again." }
                return
            }
            for attempt in 0..<40 {
                try await Task.sleep(for: .milliseconds(attempt == 0 ? 400 : 750))
                guard threadReply?.id == mine else { return }
                let state: LaunchState = try await get("/launches/\(queued.launch.id)")
                switch state.status {
                case "done":
                    show { $0.loading = false; $0.text = state.output?.reply ?? ""; if let url = state.resultUrl, !url.isEmpty { $0.link = url } }
                    return
                case "failed", "expired":
                    show { $0.loading = false; $0.error = state.message ?? "Could not read the thread" }
                    return
                default: continue
                }
            }
            show { $0.loading = false; $0.error = "The Mac helper did not answer. Is it running on this Mac?" }
        } catch {
            show { $0.loading = false; $0.error = error.localizedDescription }
        }
    }

    /// Follows a message that waits for its reply until the agent has replied (up to two hours, which is as long as pm agent waits).
    private func followReply(_ launchId: Int, label: String?) async {
        show(.progress, "Sent. Waiting for the agent to reply…", seconds: 3600)
        var failures = 0
        let until = Date().addingTimeInterval(2 * 60 * 60)
        while Date() < until {
            try? await Task.sleep(for: .seconds(2))
            let state: LaunchState
            do {
                state = try await get("/launches/\(launchId)")
                failures = 0
            } catch {
                // A dropped connection is tried again; a few in a row are not.
                failures += 1
                if failures >= 5 { show(.failure, error.localizedDescription); return }
                continue
            }
            switch state.status {
            case "done":
                let link = state.resultUrl.flatMap { $0.isEmpty ? nil : $0 }
                let reply = state.output?.reply.flatMap { $0.isEmpty ? nil : $0 }
                let action = reply.map { text in
                    BannerAction(label: "Read") { [weak self] in self?.threadReply = ThreadReply(text: text, status: state.output?.status, label: label, link: link) }
                } ?? link.map { link in BannerAction(label: "Open") { AgentLinks.open(link) } }
                show(.success, state.message ?? "The agent replied", action: action, seconds: 30)
                return
            case "failed", "expired":
                show(.failure, state.message ?? "The agent did not reply")
                return
            default: continue
            }
        }
        show(.progress, "Still waiting for the agent to reply. See the thread for what it says.")
    }

    /// Waits for the answer to "which folder?"; nil if it was dismissed.
    func chooseRepo(_ repos: [String], action: String) async -> String? {
        // A second question replaces the first, which is answered as dismissed.
        answerRepoChoice(nil)
        return await withCheckedContinuation { continuation in
            repoChoice = RepoChoice(repos: repos, action: action, answer: continuation)
        }
    }

    /// The answer to the question in `repoChoice`.
    func answerRepoChoice(_ repo: String?) {
        guard let choice = repoChoice else { return }
        repoChoice = nil
        choice.answer.resume(returning: repo)
    }

    /// Asks GitHub to run the task's pull request's failed checks again.
    func rerunChecks(_ task: PMTask) async {
        show(.progress, "Asking GitHub to re-run the failed checks…")
        do {
            let result: RerunResult = try await client().send("POST", "/tasks/\(task.id)/pull-request/rerun")
            show(.success, result.message)
            didChangeData()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// The prompt that sends an agent back to the task's pull request (`fix_ci` or `address_review`), on the clipboard.
    func copyFollowUpPrompt(_ task: PMTask, kind: String) async {
        do {
            let result: FollowUpPrompt = try await get("/tasks/\(task.id)/pull-request/prompt", query: ["kind": kind])
            Pasteboard.copy(result.prompt)
            show(.success, "Copied the follow-up prompt")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// The task written as a prompt, on the clipboard.
    func copyPrompt(_ task: PMTask) async {
        do {
            let detail: TaskDetail = try await get("/tasks/\(task.id)")
            Pasteboard.copy(detail.prompt ?? task.title)
            show(.success, "Copied the task as a prompt")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// Where the web app is (`web_url` and `web_urls` in GET /session), read once.
    private var webAddress: SessionWebAddress?

    private func readWebAddress() async -> SessionWebAddress? {
        if webAddress == nil { webAddress = try? await get("/session") }
        return webAddress
    }

    func webURL() async -> String? { await readWebAddress()?.webUrl }

    /// Every address the web app is known by (its own, and any the server was told of), for telling pm's links from others.
    func webURLs() async -> [String] {
        guard let found = await readWebAddress() else { return [] }
        let known = found.webUrls ?? found.webUrl.map { [$0] } ?? []
        // A server that does not say (it has no PUBLIC_APP_URL, or is older than this app) still has the usual address: the web app is
        // the API's without its leading "api." (api.pm.example.com and pm.example.com), or the same host.
        let all = known.isEmpty ? connection.guessedWebURLs : known
        knownWebURLs = all
        return all
    }

    /// What `webURLs()` found last, for the places that cannot wait for it (a link being clicked): empty until it has been asked.
    private(set) var knownWebURLs: [String] = []

    /// The address of a page of the web app (a task, client or project: what a note turns into a chip), on the clipboard.
    func copyURL(path: String) async {
        guard let web = await webURL() else {
            show(.failure, "pm does not know the web app's address. Set PUBLIC_APP_URL on the server")
            return
        }
        let url = "\(web)\(path)"
        Pasteboard.copy(url)
        show(.success, "Copied the task's URL")
    }

    /// Reads one project's, or one client's projects', tasks from their sources again (what a pull to refresh on that page does),
    /// not every source. `scope` is `["project": id or slug]` or `["client": slug]`. Returns what went wrong, if anything: a source
    /// that could not be read does not fail the request, it says so in its own result.
    func syncScope(_ scope: [String: String]) async -> String? {
        do {
            let results: [String: SyncOutcome] = try await client().send("POST", "/sync", body: scope)
            return results.sorted { $0.key < $1.key }.compactMap { $0.value.ok ? nil : "\($0.key.capitalized): \($0.value.message ?? "could not be read")" }.first
        } catch {
            return error.localizedDescription
        }
    }

    func sync() async {
        guard !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        show(.progress, "Syncing…")
        do {
            let _: APIClient.Empty = try await client().send("POST", "/sync")
            await loadOverview()
            didChangeData()
            show(.success, "Synced")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}
