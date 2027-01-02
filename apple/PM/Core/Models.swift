import Foundation

// What the pm API returns. Every field the screens do not need is left out, and anything that may be missing is optional,
// so a newer API never breaks an older app. Keys arrive as snake_case and are converted when decoding.

/// A task that another waits on, as its source names it.
nonisolated struct Blocker: Codable, Hashable, Sendable {
    var id: String
    var title: String
}

nonisolated struct PMTask: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var title: String
    var body: String?
    var source: String
    /// "task", "issue" or "pr".
    var kind: String?
    var externalId: String?
    var status: String?
    var state: String
    var url: String?
    /// The address a task moved to pm from Linear had there (nil for any other).
    var legacyUrl: String?
    var section: String?
    var priority: String?
    var estimateMinutes: Int?
    var dueDate: String?
    var plannedFor: String?
    /// Whole days with no activity, on the tasks of the Stale filter.
    var idleDays: Int?
    /// The day it was started, where its source says (Linear does).
    var startDate: String?
    /// When it last changed at its source, else when pm last changed it (ISO 8601).
    var sourceUpdatedAt: String?
    var updatedAt: String?
    /// When it was finished, as a moment (ISO 8601).
    var completedAt: String?
    /// How a finished task ended: "completed" or "not_planned" (closed without doing it); nil while it is not finished.
    var outcome: String?
    var focus: Bool
    var clientId: Int?
    var clientSlug: String?
    var clientName: String?
    var clientAbbreviation: String?
    var clientColor: String?
    var projectId: Int?
    var projectSlug: String?
    var projectName: String?
    var projectRepoPath: String?
    /// Every folder the task's project has on the Mac (`projectRepoPath` is the first); more than one asks which to use.
    var projectRepos: [String]?
    var openPr: Bool?
    /// Whether an agent merges when it finishes (the project's setting, or the one chosen when the task was made).
    var autoMerge: Bool?
    /// Whether a second agent reviews its pull request (then nothing merges by itself).
    var aiReview: Bool?
    var subtaskCount: Int?; var childrenDone: Int?; var childrenTotal: Int?
    /// The task it is a subtask of: its title, and pm's id for it when pm holds it (nil when the parent is at the source only).
    var parentId: Int?
    var parentTitle: String?
    var recurring: Bool?
    /// The open tasks it waits on (a pm task's or a Linear issue's "blocked by").
    var blockedBy: [Blocker]?
    var prStatus: PRStatus?
    var recurringLabel: String?
    /// The agent set to start on its due day, and whether that run is still to come.
    var dueAgent: DueAgent?
    /// The day a task of a series first shows in lists (YYYY-MM-DD).
    var showOn: String?
    /// Its repeat and scheduled agent, when the page loads it.
    var schedule: TaskSchedule?
    var prCount: Int?
    var prUrl: String?
    var threadStatus: String?
    /// The type of agent last started on this task ("coding", "research" or "design"), when the page loads it: the one its button offers first.
    var lastAgentType: String?
    /// The design tools connected in Settings (nil until the page loads the task): Design is offered while there is one.
    var designTools: [DesignToolRef]?
    var threadLink: String?
    /// What pm found behind the thread's status: a command the agent started that is still running ("process") or a pull request it watches for checks and reviews ("watch"), both on a working thread, or a question its turn ended on ("question", on an idle one), and since when the thread has been as it is (ISO 8601).
    var threadReason: String?
    var threadSince: String?
    /// What a thread left in its own worktree that is saved nowhere else: files not committed and commits on no remote branch (nil when nothing).
    var threadDirty: Int?
    var threadUnpushed: Int?
    var assignees: [String]?
    /// Whether the project reads only what is assigned to you (then every task is yours and naming the assignee says nothing). Nil when unknown.
    var projectAssignedOnly: Bool?
    /// Who opened it at its source, when the source says.
    var author: String?
    /// How many comments it has (nil when its source does not say), when and by whom the newest was written (ISO 8601), and whether that was you.
    var commentCount: Int?
    var lastCommentAt: String?
    var lastCommentBy: String?
    var lastCommentMine: Bool?
    /// A waiting task someone else has commented on since it was marked waiting: the reply it was waiting for.
    var newReply: Bool?
    var emailReply: EmailReply? // that reply, when it came by email (sent only to who may see your email)
    /// The estimate its source gives (ClickUp, Jira), which counts when you have not set your own.
    var sourceEstimateMinutes: Int?
    /// Who put it on your list, when someone else did (nil when the source does not say), when, and when you said you had seen it (ISO 8601).
    var assignedBy: String?
    var assignedAt: String?
    var assignedAckAt: String?
    var labels: [String]?
    /// "waiting" (with the client, or on anyone else) or "in_review": pm's own mark, or what the source's status says. Nil on an older server.
    var hold: String?
    /// Who a waiting task waits on, when it has been said; and since when (pm's own mark), and the day to follow up (YYYY-MM-DD).
    var holdNote: String?
    var holdSince: String?
    var followUpOn: String?
    /// A snooze: set aside in pm until `followUpOn`, nothing changed at the source.
    var snoozed: Bool?
    /// The moment a snooze to a time comes back (SDC-255); `followUpOn` is its day. A snooze without it comes back when its day starts.
    var snoozedUntil: String?
    /// What a change made at the source said ("Moved ENG-5 to Site"); only on the answer to a change.
    var message: String?

    /// GET /tasks/lookup: the task pm holds for a link to an issue at its source, as much as a chip shows.
    nonisolated struct Lookup: Decodable, Sendable {
        var id: Int
        var title: String
        var state: String
        var outcome: String?
        var source: String
    }

    var isDone: Bool { state == "done" || state == "dropped" }
    /// Finished by closing it without doing it (GitHub's "not planned", Linear's canceled).
    var isNotPlanned: Bool { state == "dropped" || (state == "done" && outcome == "not_planned") }
    /// What the icon and label show: `dropped` for a task closed without doing it, else its state.
    var shownState: String { isNotPlanned ? "dropped" : state }
    /// "Done · Dec 10" or "Not planned · Dec 10": how it ended, with the day when pm knows it.
    var doneText: String {
        let word = isNotPlanned ? "Not planned" : "Done"
        guard let completedAt, let moment = ISO8601DateFormatter.moment(completedAt) else { return word }
        return "\(word) \(Day.short(Day.string(moment)))"
    }
    var isActive: Bool { state == "active" }
    /// Someone else assigned it to you and you have not yet said you have seen that.
    var isNewlyAssigned: Bool { assignedAt != nil && assignedAckAt == nil && !isDone }
    /// What the pill on a task says when someone else put it on your list ("Assigned by Dana", or "Assigned to you" when the source does not say who); nil otherwise.
    var assignedLabel: String? {
        guard assignedAt != nil, !isDone else { return nil }
        return assignedBy.map { "Assigned by \($0)" } ?? "Assigned to you"
    }
    /// "Assigned by Dana · 2 hours ago", or "Assigned to you · 2 hours ago" when the source does not say who.
    var assignedText: String {
        var parts = [assignedBy.map { "Assigned by \($0)" } ?? "Assigned to you"]
        if let assignedAt, let moment = ISO8601DateFormatter.moment(assignedAt) { parts.append(moment.formatted(.relative(presentation: .named, unitsStyle: .wide))) }
        return parts.joined(separator: " ")
    }
    /// Who has it, on the task's page: named when one person both opened it and has it, or when it is not just you.
    var showsAssignee: Bool { showsAssigneesInRow || (assignees?.count == 1 && assignees?.first == author) }
    /// Only you have it: the one assignee, on a project that reads only your work.
    var isAssignedToMeAlone: Bool { assignees?.count == 1 && projectAssignedOnly != false }
    /// Minutes it is expected to take: yours, else its source's.
    var shownEstimate: Int? { estimateMinutes ?? sourceEstimateMinutes }
    /// The first names of who it is assigned to, "Dana, Sam" or "Dana, Sam +2"; nil when nobody is.
    var assigneeText: String? {
        let names = assignees ?? []
        guard !names.isEmpty else { return nil }
        let shown = names.prefix(2).joined(separator: ", ")
        return names.count > 2 ? "\(shown) +\(names.count - 2)" : shown
    }
    /// Whether a row names the assignees: on a project that reads everything, or when more than one has it (on yours alone it would only say you).
    var showsAssigneesInRow: Bool { !(assignees ?? []).isEmpty && (projectAssignedOnly == false || (assignees ?? []).count > 1) }
    /// "Last comment by Dana, 2 hours ago" ("by you" when it was yours); nil when there is none.
    var lastCommentText: String? {
        if newReply == true, let text = emailReply?.text { return text }
        guard let lastCommentAt, let moment = ISO8601DateFormatter.moment(lastCommentAt) else { return nil }
        let who = lastCommentMine == true ? "you" : (lastCommentBy ?? "someone")
        return "Last comment by \(who), \(moment.formatted(.relative(presentation: .named, unitsStyle: .wide)))"
    }
    /// What the comment chip says: "Reply from Dana" on a waiting task that has been answered, else the count ("3"), or "Comment" when the source does not count.
    var commentChipText: String? {
        guard lastCommentAt != nil || emailReply != nil, !isDone else { return nil }
        if newReply == true { return "Reply from \(emailReply?.fromName ?? lastCommentBy ?? "someone")" }
        return commentCount.map(String.init) ?? "Comment"
    }
    /// "Opened by Dana · Last comment by Sam, 2 hours ago": who made it and the newest comment, for the task's page. Nil with neither.
    var sourceFactsText: String? {
        let parts = [author.map { "Opened by \($0)" }, lastCommentText].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
    /// The last time the task changed.
    var lastUpdated: Date? { (sourceUpdatedAt ?? updatedAt).flatMap(ISO8601DateFormatter.moment) }
    /// "Updated 3 hours ago · Started Dec 4": when it last changed and, if it has been, when it was started. Nil with neither.
    var historyText: String? {
        var parts: [String] = []
        if let moment = lastUpdated { parts.append("Updated \(moment.formatted(.relative(presentation: .named, unitsStyle: .wide)))") }
        if let start = startDate, start <= Day.today() { parts.append("Started \(Day.short(start))") }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
    /// With someone else (the client, say): not yours to work on until the follow-up day.
    var isWaiting: Bool { hold == "waiting" && !isDone }
    /// Someone is checking the work.
    var isInReview: Bool { hold == "in_review" && !isDone }
    /// A waiting task whose follow-up day has come.
    func followUpDue(today: String = Day.today()) -> Bool { isWaiting && (followUpOn ?? "9999") <= today }
    /// Set aside in pm until a day (the moon): the waiting mark, with nobody to wait on. Asleep: its day has not come, so rows show it dimmed.
    var isSnoozed: Bool { snoozed == true && hold == "waiting" && !isDone }
    var isAsleep: Bool { asleep(on: Day.today()) }
    func asleep(on today: String, now: Date = .now) -> Bool {
        guard isSnoozed else { return false }
        if let moment = snoozedUntil.flatMap(ISO8601DateFormatter.moment) { return moment > now }
        return (followUpOn ?? "") > today
    }
    /// Soonest to wake first: by the day it wakes, then the time (a snooze made without a time wakes as the day starts).
    static func wakesSooner(_ left: PMTask, _ right: PMTask) -> Bool {
        let (leftDay, rightDay) = (left.followUpOn ?? "", right.followUpOn ?? "")
        if leftDay != rightDay { return leftDay < rightDay }
        return (left.snoozedUntil.flatMap(ISO8601DateFormatter.moment) ?? .distantPast) < (right.snoozedUntil.flatMap(ISO8601DateFormatter.moment) ?? .distantPast)
    }
    /// "Waiting on Dana · 3 days · follow up Dec 18": who it waits on, for how long and when to follow up, as far as pm knows.
    func waitingText(today: String = Day.today()) -> String {
        if isSnoozed { return asleep(on: today) ? "Snoozed until \(SnoozeChoice.text(day: followUpOn, moment: snoozedUntil))" : "Snooze ended" }
        var parts = [waitingTitle]
        if let days = waitingDays(today: today) { parts.append(days) }
        if let followUpOn { parts.append("follow up \(Day.short(followUpOn))") }
        return parts.joined(separator: ", ")
    }
    var waitingTitle: String { holdNote.map { "Waiting on \($0)" } ?? "Waiting" }
    /// How long it has waited ("today", "3 days"), when pm marked it.
    func waitingDays(today: String = Day.today()) -> String? {
        guard let since = holdSince.flatMap(ISO8601DateFormatter.moment) else { return nil }
        let days = max(0, Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: since), to: Day.date(today) ?? .now).day ?? 0)
        return days == 0 ? "today" : days == 1 ? "1 day" : "\(days) days"
    }
    /// The day this task is for: the one planned for it, else its due date. A waiting task's is its follow-up day (none when it has none).
    var scheduledDay: String? { isWaiting ? followUpOn : plannedFor ?? dueDate }
    /// pm can start, finish, reopen and close a task at its source everywhere but Bitbucket, which it only reads.
    var canChangeStatus: Bool { source != "bitbucket" }
    /// pm can change the due date at its source for pm itself, ClickUp, Linear and Jira; GitHub issues have none of their own.
    var canChangeDueDate: Bool { ["clickup", "linear", "jira", "pm"].contains(source) }
    /// pm can change the priority at its source for pm itself, ClickUp, Linear and Jira; GitHub has none, and Bitbucket is read only.
    var canChangePriority: Bool { ["clickup", "linear", "jira", "pm"].contains(source) && kind != "pr" }
    /// pm can change the description at pm itself, GitHub, ClickUp and Linear (Jira keeps its own document format).
    var canEditBody: Bool { ["github", "clickup", "linear", "pm"].contains(source) }
    /// pm can read a task's comments and add one at its source: pm itself, GitHub, ClickUp and Linear (Jira keeps its own document format).
    var canComment: Bool { ["github", "clickup", "linear", "pm"].contains(source) }
    /// pm can move a Linear issue or a task made in pm to another project; every other source stays where it was made.
    var canMoveProject: Bool { ["linear", "pm"].contains(source) && kind != "pr" }
    /// pm can make a subtask under a pm task, a GitHub issue (a sub-issue), a ClickUp task or a Linear issue, and make such a task a subtask of another. Jira keeps subtasks as an issue type of their own.
    var canHaveSubtasks: Bool { ["github", "clickup", "linear", "pm"].contains(source) && kind != "pr" && projectId != nil }
    /// The AI can research an open task that is not a pull request, and report back as a comment, at pm itself, GitHub, ClickUp and Linear (the sources pm comments on).
    var canResearch: Bool { !isDone && ["github", "clickup", "linear", "pm"].contains(source) && kind != "pr" }
    /// The AI can do design work on a task it could research, while a design tool (Doop, Figma…) is connected in Settings.
    var canDesign: Bool { canResearch && !(designTools ?? []).isEmpty }
    /// pm can delete a task in pm itself or at Linear, ClickUp and Jira, and close a GitHub issue as not planned (GitHub cannot delete issues). Not pull requests.
    var canDelete: Bool { ["github", "clickup", "linear", "jira", "pm"].contains(source) && kind != "pr" }
    /// What deleting says before it happens: where the task goes, and that it cannot be undone.
    var deleteWarning: String {
        let name = "\(externalId ?? "#\(id)") \u{201C}\(title)\u{201D}"
        if source == "pm" { return "Delete \(name)? Its comments go with it, and that cannot be undone." }
        if source == "github" { return "GitHub cannot delete issues, so \(name) will be closed as not planned instead." }
        let place = ["clickup": "ClickUp", "linear": "Linear", "jira": "Jira"][source] ?? source.capitalized
        return "Delete \(name) in \(place)? It is removed there as well as from pm, and that cannot be undone."
    }
}

/// DELETE /tasks/:id: what was done ("Deleted ENG-5 in Linear", or the GitHub issue closed instead).
nonisolated struct TaskDeleted: Decodable, Sendable {
    var message: String
    var deleted: Bool
}

/// POST /tasks/:id/threads: the thread that was connected (the app only needs what was said).
nonisolated struct ThreadConnected: Decodable, Sendable {
    var message: String?
}

/// Where a task's pull request stands (the task is one, or has one open): its checks, its review, whether it merges, and open threads.
nonisolated struct PRStatus: Codable, Hashable, Sendable {
    var checks: String?
    var review: String?
    var mergeable: String?
    var threads: Int?
    var headRef: String?

    var checksFailing: Bool { checks == "failing" }
    var changesRequested: Bool { review == "changes_requested" }
    var hasConflict: Bool { mergeable == "conflicting" }
    var openThreads: Int { threads ?? 0 }
    /// Something an agent can be sent back to fix: failing checks, changes requested, or open review comments.
    var needsReview: Bool { changesRequested || openThreads > 0 }

    var checksText: String? {
        switch checks {
        case "failing": "CI failing"
        case "passing": "CI passing"
        case "pending": "CI running"
        default: nil
        }
    }

    var reviewText: String? {
        switch review {
        case "changes_requested": "Changes requested"
        case "approved": "Approved"
        case "review_required": "Review needed"
        default: nil
        }
    }

    var threadsText: String? { openThreads > 0 ? "\(openThreads) open \(openThreads == 1 ? "comment" : "comments")" : nil }
    var conflictText: String? { hasConflict ? "Merge conflict" : nil }

    /// What is wrong, for a task list row: only failures and asks, never good news.
    var problemTexts: [String] { [checksFailing ? checksText : nil, changesRequested ? reviewText : nil, conflictText, threadsText].compactMap { $0 } }
}

/// One task as the task page shows it: with its prompt, branch, subtasks and connected agent threads.
nonisolated struct TaskDetail: Decodable, Sendable {
    var task: PMTask
    var prompt: String?
    var branch: String?
    var subtasks: [PMTask]
    var threadStates: [TaskThread]
    /// The AI's research and design runs, in the background (SDC-286): the ones still going and the latest that ended.
    var backgroundRuns: [BackgroundRun]
    /// The open pull requests that name the task (the ones its agents opened are in `threadStates`).
    var pullRequests: [PMTask]
    /// The latest AI review of each pull request.
    var aiReviews: [AIReview]
    /// How it was wrapped up once its pull request merged (nil until then).
    var wrapUp: WrapUpRecord?
    /// The Gmail conversations connected to it (SDC-255).
    var emails: [TaskEmail]
    /// The AI's answer to a research or design, while it waits to be read.
    var agentResponse: AgentResponse?
    /// What has happened to it (agents, runs, pull requests, wrap-up), newest first. Comments are not in it.
    var activity: [TaskActivity]

    /// Every pull request the task has, once each (see `TaskPullRequest.of`).
    var pulls: [TaskPullRequest] { TaskPullRequest.of(self) }

    private enum Keys: String, CodingKey { case prompt, branch, subtasks, threadStates, backgroundRuns, pullRequests, aiReviews, wrapUp, emails, agentResponse, activity }

    init(from decoder: Decoder) throws {
        task = try PMTask(from: decoder)
        let container = try decoder.container(keyedBy: Keys.self)
        prompt = try container.decodeIfPresent(String.self, forKey: .prompt)
        branch = try container.decodeIfPresent(String.self, forKey: .branch)
        subtasks = try container.decodeIfPresent([PMTask].self, forKey: .subtasks) ?? []
        threadStates = try container.decodeIfPresent([TaskThread].self, forKey: .threadStates) ?? []
        backgroundRuns = try container.decodeIfPresent([BackgroundRun].self, forKey: .backgroundRuns) ?? []
        pullRequests = try container.decodeIfPresent([PMTask].self, forKey: .pullRequests) ?? []
        aiReviews = try container.decodeIfPresent([AIReview].self, forKey: .aiReviews) ?? []
        wrapUp = try container.decodeIfPresent(WrapUpRecord.self, forKey: .wrapUp)
        emails = try container.decodeIfPresent([TaskEmail].self, forKey: .emails) ?? []
        agentResponse = try container.decodeIfPresent(AgentResponse.self, forKey: .agentResponse)
        activity = try container.decodeIfPresent([TaskActivity].self, forKey: .activity) ?? []
    }
}

nonisolated struct Project: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var slug: String
    var name: String
    var status: String?
    var description: String?
    /// The letters its tasks made in pm are numbered with ("SDC" for SDC-12); nil until it has one.
    var taskKey: String?
    var repoPath: String?
    /// The project's folders on the Mac, the first being `repoPath`.
    var repos: [String]?
    var clientId: Int?
    var clientSlug: String?
    var clientName: String?
    var clientAbbreviation: String?
    var clientColor: String?
    var githubRepo: String?
    /// Every GitHub repository the project follows (`githubRepo` is the first).
    var githubRepos: [String]?
    var openCount: Int?
    var activeCount: Int?
    var lastActivityAt: String?
    /// The earliest day among its open tasks: before today, something is late.
    var earliestDay: String?
    // What the edit form changes.
    var baseBranch: String?
    var instructions: String?
    var agentProvider: String?
    var agentModel: String?
    /// The app this project's agents start in ("t3", "claude" or "codex"); nil follows the choice in Settings.
    var agentApp: String?
    /// The type of agent last started on this project's tasks ("coding", "research" or "design"): the one a new task offers first.
    var lastAgentType: String?
    /// The app this project's research agents run in ("claude"); nil follows the choice in Settings.
    var researchApp: String?
    /// Open a pull request when the work is done: true, false, or nil to follow the client.
    var autoPr: Bool?
    /// What the client's own pull request setting is, for a project that follows it (`autoPr` nil).
    var clientAutoPr: Bool?
    /// Merge when the work is done (after the pull request's checks, or straight into the default branch with none): off unless turned on.
    var autoMerge: Bool?
    /// Once its pull request is merged (needs `autoMerge`), move the task to In Review (`reviewOnMerge`) or mark it done (`finishOnMerge`) at its source: both off unless turned on.
    var reviewOnMerge: Bool?
    var finishOnMerge: Bool?
    /// A second agent reviews each pull request (off unless turned on), with this provider and model (nil: T3's default).
    var aiReview: Bool?
    /// Failing checks and review findings go back to the agent that wrote the pull request.
    var autoFix: Bool?
    var reviewProvider: String?
    var reviewModel: String?
    var assignedOnly: Bool?
    var clickupTargets: [SourceTarget]?
    var linearTargets: [SourceTarget]?
    /// Jira projects it follows, `[{kind: "project", id: "WEB"}]`.
    var jiraTargets: [SourceTarget]?
    /// Bitbucket repositories it follows (`workspace/repo`).
    var bitbucketRepos: [String]?
    /// The connected account that reads each source's places; nil is any account that can see them.
    var githubAccountId: Int?
    var clickupAccountId: Int?
    var linearAccountId: Int?
    var jiraAccountId: Int?
    var bitbucketAccountId: Int?
    /// The day the project is due: the one set in pm, else the one a source reports (`targetDateSource`: "pm", "linear", or nil with none).
    var targetDate: String?
    /// The day set in pm itself, which wins over a source's: what the edit form changes.
    var ownTargetDate: String?
    var targetDateSource: String?
    /// The day the project was made in pm: where its timeline starts.
    var startDate: String?
    /// Dated marks on the timeline: pm's own and the ones the sources report (a GitHub milestone, the end of a Linear cycle).
    var milestones: [ProjectMilestone]?
    /// How far along it is: tasks done of tasks done and open.
    var progress: ProjectProgress?

    /// Whether a Linear task can be moved here: the project follows a Linear project or team (a task made in pm can go to any project).
    var followsLinear: Bool { !(linearTargets ?? []).isEmpty }
}

/// A ClickUp list, folder or space, a Linear team or project, or a Jira project, a project reads tasks from.
nonisolated struct SourceTarget: Codable, Hashable, Sendable {
    var kind: String?
    var url: String?
    var name: String?
    var id: String?

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Keys.self)
        kind = try? container.decodeIfPresent(String.self, forKey: .kind)
        url = try? container.decodeIfPresent(String.self, forKey: .url)
        name = try? container.decodeIfPresent(String.self, forKey: .name)
        // Ids come as text from ClickUp and may come as numbers elsewhere.
        if let text = try? container.decodeIfPresent(String.self, forKey: .id) { id = text } else if let number = try? container.decodeIfPresent(Int.self, forKey: .id) { id = String(number) }
    }

    private enum Keys: String, CodingKey { case kind, url, name, id }

    /// The way to say it back to the API: its address when it has one, else `kind:id` (a bare id is a ClickUp list).
    var reference: String? {
        if let url, !url.isEmpty { return url }
        guard let id, !id.isEmpty else { return nil }
        guard let kind, !kind.isEmpty, kind != "list" else { return id }
        return "\(kind):\(id)"
    }

    /// A Jira project as the API reads it back: `project:WEB`. Its address is a link to the project, which the API takes only
    /// from an issue, so the key is what goes back.
    var jiraReference: String? {
        guard let id, !id.isEmpty else { return nil }
        return "project:\(id)"
    }
}

nonisolated struct ProjectDetail: Decodable, Sendable {
    var project: Project
    var tasks: [PMTask]

    private enum Keys: String, CodingKey { case tasks }

    init(from decoder: Decoder) throws {
        project = try Project(from: decoder)
        tasks = try decoder.container(keyedBy: Keys.self).decodeIfPresent([PMTask].self, forKey: .tasks) ?? []
    }
}

nonisolated struct Client: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var slug: String
    var name: String
    /// Two or three letters or digits, no two clients the same; shown where the name doesn't fit.
    var abbreviation: String?
    var color: String?
    var status: String? // active, paused or done; nil reads as active
    var projectCount: Int?
    var openCount: Int?
    var activeCount: Int?
    /// The ClickUp workspace it is tied to.
    var clickupWorkspace: SourceTarget?
    /// The weekdays (and halves of the day) its work is planned on; none means any day.
    var rhythm: [RhythmDay]?
    /// The hours it pays for each `retainerPeriod` (weekly, monthly or quarterly); nil for no retainer.
    var retainerHours: Double?
    var retainerPeriod: String?
    /// The earliest day among its open tasks: before today, something is late.
    var earliestDay: String?
    /// The pause or hand-off in force, or coming.
    var pause: ClientPauseInfo?
    /// When its weekly summary was last copied to be sent (ISO 8601); nil if never.
    var updateSentAt: String?
}

/// GET /clients/:ref/next: the client's next meeting in the coming two weeks, if there is one.
nonisolated struct ClientNextMeeting: Decodable, Sendable {
    var nextMeeting: Meeting?

    nonisolated struct Meeting: Decodable, Hashable, Sendable {
        var title: String
        var start: String
        var url: String?

        /// "Today 11:00", "Tue 11:00" within the week, else "Jan 8 11:00".
        func when(today: String = Day.today()) -> String {
            guard let moment = ISO8601DateFormatter.moment(start) else { return "" }
            let day = Day.string(moment)
            let parts = Calendar.current.dateComponents([.hour, .minute], from: moment)
            let time = Clock.figures("\(day)T\(Clock.text((parts.hour ?? 0) * 60 + (parts.minute ?? 0)))")
            let name = day == today ? "Today" : day == Day.adding(1, to: today) ? "Tomorrow"
                : day > today && day <= Day.adding(6, to: today) ? String(Day.weekday(day).prefix(3)) : Day.short(day)
            return "\(name) \(time)"
        }
    }
}

nonisolated struct ClientPauseInfo: Codable, Hashable, Sendable {
    var kind: String
    var startsOn: String?
    var endsOn: String?
    var handedTo: String?
}

/// One weekday of a client's rhythm: 0 is Sunday, 6 Saturday; `part` is `morning` or `afternoon`, or nil for the whole day.
nonisolated struct RhythmDay: Codable, Hashable, Sendable {
    var day: Int
    var part: String?
}

nonisolated struct ClientDetail: Decodable, Sendable {
    var client: Client
    var projects: [Project]
    var tasks: [PMTask]

    private enum Keys: String, CodingKey { case projects, tasks }

    init(from decoder: Decoder) throws {
        client = try Client(from: decoder)
        let container = try decoder.container(keyedBy: Keys.self)
        projects = try container.decodeIfPresent([Project].self, forKey: .projects) ?? []
        tasks = try container.decodeIfPresent([PMTask].self, forKey: .tasks) ?? []
    }
}

/// GET /clients/:ref/summary: the client's week as text (done, in progress, waiting, coming up, and a retainer's hours line when Biz was read).
nonisolated struct ClientSummary: Decodable, Sendable {
    var markdown: String
}

/// GET /review: every client's last week, grouped by client, with the same text the web app copies.
nonisolated struct WeeklyReview: Decodable, Sendable {
    struct Totals: Decodable, Sendable {
        var finished: Int
        var slipped: Int
        var active: Int
        /// Missing from an older server.
        var waiting: Int
        var upcoming: Int

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            finished = try container.decode(Int.self, forKey: .finished)
            slipped = try container.decode(Int.self, forKey: .slipped)
            active = try container.decode(Int.self, forKey: .active)
            waiting = try container.decodeIfPresent(Int.self, forKey: .waiting) ?? 0
            upcoming = try container.decode(Int.self, forKey: .upcoming)
        }

        private enum CodingKeys: String, CodingKey { case finished, slipped, active, waiting, upcoming }
    }

    struct ClientReview: Decodable, Identifiable, Sendable {
        var slug: String
        var name: String
        var color: String?
        var finished: [PMTask]
        var slipped: [PMTask]
        var active: [PMTask]
        /// Missing from an older server.
        var waiting: [PMTask]
        var upcoming: [PMTask]
        var id: String { slug }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            slug = try container.decode(String.self, forKey: .slug)
            name = try container.decode(String.self, forKey: .name)
            color = try container.decodeIfPresent(String.self, forKey: .color)
            finished = try container.decode([PMTask].self, forKey: .finished)
            slipped = try container.decode([PMTask].self, forKey: .slipped)
            active = try container.decode([PMTask].self, forKey: .active)
            waiting = try container.decodeIfPresent([PMTask].self, forKey: .waiting) ?? []
            upcoming = try container.decode([PMTask].self, forKey: .upcoming)
        }

        private enum CodingKeys: String, CodingKey { case slug, name, color, finished, slipped, active, waiting, upcoming }
    }

    var totals: Totals
    var clients: [ClientReview]
    var markdown: String
    /// Asked for a week (`GET /review?week=`, SDC-281): which one, and whether it is `past`, `current` or `future` (see `WeekMode`). Absent for the last days.
    var week: WeekKickoff.Span?
    var mode: String?
}

/// GET /wrapup: a day's done tasks and what is still open from its plan or due dates, with the next working day to carry them to.
nonisolated struct DayWrapup: Decodable, Sendable {
    /// A task still open, and why it is listed: "planned" for the day, "due" that day with no plan, or "earlier".
    struct Open: Decodable, Identifiable, Sendable {
        var task: PMTask
        var reason: String
        var id: Int { task.id }

        private enum Keys: String, CodingKey { case reason }

        init(from decoder: Decoder) throws {
            task = try PMTask(from: decoder)
            reason = try decoder.container(keyedBy: Keys.self).decode(String.self, forKey: .reason)
        }

        var reasonText: String {
            switch reason {
            case "planned": "Planned today"
            case "due": "Due today"
            default: "From earlier"
            }
        }
    }

    struct NextPlan: Decodable, Sendable {
        var id: Int
        var status: String
    }

    var day: String
    var nextDay: String
    var done: [PMTask]
    var unfinished: [Open]
    var nextPlan: NextPlan?
    var markdown: String
}

/// POST /wrapup/carry: plan these tasks for a day.
nonisolated struct WrapupCarry: Encodable, Sendable {
    var taskIds: [Int]
    var to: String
}

nonisolated struct WrapupCarried: Decodable, Sendable {
    var to: String
    var moved: Int
}

nonisolated struct AgentStatus: Codable, Hashable, Sendable {
    var online: Bool
    var host: String?
    var seenAt: String?
    /// An always-on agent that does the AI's work while the Mac is offline, when one was ever set up.
    var standby: Standby?

    nonisolated struct Standby: Codable, Hashable, Sendable {
        var online: Bool
        var host: String?
        var seenAt: String?
    }

    /// The standby's name while it is the one answering.
    var standingBy: String? { !online && standby?.online == true ? standby?.host : nil }
}

nonisolated struct SyncRun: Codable, Hashable, Identifiable, Sendable {
    var source: String
    var startedAt: String?
    var finishedAt: String?
    var ok: Bool
    var itemCount: Int?
    var message: String?
    var lastOkAt: String?
    var rateRemaining: Int?
    var rateLimit: Int?
    var problems: [Problem]?
    var id: String { source }

    /// A project that did not read at its last sync.
    nonisolated struct Problem: Codable, Hashable, Sendable {
        var scope: String
        var name: String?
        var message: String?
        var lastOkAt: String?
    }

    /// "4,812 of 5,000 requests left", when the source reported its allowance.
    var allowanceText: String? {
        guard let remaining = rateRemaining else { return nil }
        return "\(remaining.formatted()) \(rateLimit.map { "of \($0.formatted()) " } ?? "")requests left"
    }
}

/// Where a source sends webhooks, and whether one is working.
nonisolated struct Webhook: Codable, Hashable, Sendable {
    var source: String
    var url: String?
    var secretSet: Bool
    var live: Bool
    var seenAt: String?
    var count: Int?

    var stateText: String {
        live ? "live, \(count ?? 0) \((count ?? 0) == 1 ? "event" : "events") so far" : secretSet ? "set up, waiting for the first event" : "not set up"
    }
}

nonisolated struct WebhookList: Codable, Hashable, Sendable {
    var webhooks: [Webhook]
    var intervalMinutes: Int?
    var fallbackMinutes: Int?
}

nonisolated struct Counts: Codable, Hashable, Sendable {
    var open: Int
    var active: Int
    var focus: Int
}

/// The server's answer to "has anything changed?": `version` is different whenever something an app shows did.
nonisolated struct Pulse: Decodable, Sendable {
    var version: String
    /// Whether the server holds a question that carries `since` and `wait` until something changes (an older one answers at once).
    var longPoll: Bool?
    var viewing: Bool?
    var syncedAt: String?
    /// How far the server is ahead of the clients, and the oldest it still serves (see `UpdateStatus`).
    var apiLevel: Int?
    var minClientLevel: Int?
    /// The newest release on GitHub, when the server knows its repository and has read it.
    var latestRelease: LatestRelease?
    /// Whether the server only reads from the sources (GitHub, ClickUp, Linear, Google), as the local stack does: nothing is changed there.
    var sourcesReadOnly: Bool?
    /// Whether the server holds made-up demo data and no real accounts (the local stack's default).
    var demoData: Bool?

    var updateStatus: UpdateStatus { UpdateStatus.of(apiLevel: apiLevel, minClientLevel: minClientLevel) }

    /// Whether a new version means the app should read again: not the first one it sees (it has just read everything).
    static func moved(from known: String?, to version: String) -> Bool {
        guard let known else { return false }
        return known != version
    }
}

nonisolated struct Overview: Decodable, Sendable {
    var counts: Counts
    var projects: [Project]
    var focus: [PMTask]
    var active: [PMTask]
    var agents: [PMTask]?
    var sync: [SyncRun]
    var agent: AgentStatus
    /// Tasks someone else assigned to you that you have not marked seen.
    var assigned: [PMTask]?
    /// What the Workflows have to say (the launcher's empty state); an older server leaves it out.
    var workflows: WorkflowNotices?
}

nonisolated struct SearchResults: Decodable, Sendable {
    var tasks: [PMTask]
    var projects: [Project]
    var clients: [Client]
    static let empty = SearchResults(tasks: [], projects: [], clients: [])
}

nonisolated struct Account: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    var provider: String
    var login: String
    var name: String?
    var avatarUrl: String?
    var createdAt: String?
    var disabled: Bool?
    /// What the last test of the account's token found: ok, needs_reconnect, or unknown (never tested).
    var status: String?
    var statusMessage: String?
    var checkedAt: String?
    /// Holds a pasted token rather than an OAuth sign-in, so reconnecting asks for a new one.
    var token: Bool?

    /// How the account is shown: switched off, working, needing a new sign-in, or never tested.
    var state: State {
        if disabled == true { return .disabled }
        switch status { case "ok": return .connected; case "needs_reconnect": return .needsReconnect; default: return .notChecked }
    }

    enum State { case connected, needsReconnect, disabled, notChecked }
}

nonisolated struct Accounts: Decodable, Sendable {
    var accounts: [Account]
    var providers: [String: ProviderStatus]?
}

/// What testing, disabling or enabling an account answers: its new state, and for a test or an enable whether it works.
nonisolated struct AccountCheck: Decodable, Sendable {
    var account: Account
    var status: String?
    var message: String?
    var working: Bool?
}

/// Somewhere a project's new tasks can be made: pm itself (listed first, and the default), its repository, a ClickUp list, a Linear team or project.
nonisolated struct TaskDestination: Codable, Hashable, Identifiable, Sendable {
    var source: String
    var kind: String
    var id: String
    var name: String
    var label: String
    var key: String { "\(source):\(kind):\(id)" }
    /// "Eng" for "Linear: Eng (team)": the logo already says where.
    var place: String {
        var text = label
        // The source's name leads ("Linear: "); an older server used a middle dot.
        if let lead = text.range(of: ": ") ?? text.range(of: " \u{B7} ") { text = String(text[lead.upperBound...]) }
        if text.hasSuffix(" (team)") { text.removeLast(7) }
        return text
    }
    /// What the closed "Create in" field says: "in pm", "in Linear: Eng".
    var closedTitle: String {
        var text = label
        if text.hasSuffix(" (team)") { text.removeLast(7) }
        return "in \(text)"
    }
    /// "Team", "Project", "List" or "Repository".
    var kindLabel: String {
        switch kind {
        case "team": "Team"
        case "project": "Project"
        case "list": "List"
        case "repo": "Repository"
        default: kind.capitalized
        }
    }
    /// GitHub issues have no due date.
    var supportsDueDate: Bool { source != "github" }
}

nonisolated struct TaskDestinations: Decodable, Sendable {
    var destinations: [TaskDestination]
    var problems: [String]?
    /// Who "me" is at each source (github, clickup, linear; pm's own tasks need none): the login of the account that makes the task.
    var assignees: [String: String]?
}

/// What POST /tasks takes. Left out, the destination is the project's first.
nonisolated struct NewTaskBody: Encodable, Sendable {
    struct Place: Encodable, Sendable { var source: String; var kind: String; var id: String }
    /// Left out for a subtask, which goes where its parent is.
    var project: Int?
    var title: String
    var body: String?
    var dueDate: String?
    var destination: Place?
    var assignToMe: Bool
    /// What an agent does when it finishes this task; left out, the project's settings apply.
    var openPr: Bool?
    var autoMerge: Bool?
    var aiReview: Bool?
    /// The task (pm's id) to make this one a subtask of.
    var parentId: Int?
    /// How long it is expected to take, in minutes (a size); left out, it has no estimate. Kept in pm only.
    var estimateMinutes: Int?
    /// urgent, high, medium or low, set in pm itself or at the source after the task is made (ClickUp and Linear); left out for none.
    var priority: String?
    /// A repeat (pm) and the agent to start when it is due.
    var schedule: ScheduleBody?
}

nonisolated struct CreatedTask: Decodable, Sendable {
    var id: Int
    var message: String?
}

extension Project {
    /// Whether an agent opens a pull request for its tasks: the project's own choice, else its client's.
    var opensPullRequests: Bool { autoPr ?? clientAutoPr ?? false }
}
