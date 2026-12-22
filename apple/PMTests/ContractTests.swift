import Foundation
import Testing
@testable import PM

/// Decodes the API's real answers, saved in `contracts/` at the repository root (made by `npm run contracts:update`, which the API's
/// own tests check against the server). When the API changes what it says, those files change, and a model that no longer fits fails here.
struct ContractTests {
    private static let folder = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("contracts")

    fileprivate func contract<T: Decodable>(_ name: String, as type: T.Type = T.self) throws -> T {
        let data = try Data(contentsOf: Self.folder.appendingPathComponent("\(name).json"))
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        do { return try decoder.decode(T.self, from: data) } catch { throw ContractError(name: name, underlying: error) }
    }

    private struct ContractError: Error, CustomStringConvertible {
        let name: String
        let underlying: Error
        var description: String { "contracts/\(name).json no longer decodes: \(underlying)" }
    }

    @Test func theOverviewDecodes() throws {
        let overview: Overview = try contract("overview")
        #expect(overview.counts.open == 2)
        #expect(overview.projects.map(\.name) == ["Site"])
        #expect(overview.focus.map(\.title) == ["Move DNS"])
    }

    @Test func theWrapUpQueueAndOneTasksWrapUpDecode() throws {
        let queue: WrapUpQueue = try contract("wrap-ups")
        #expect(queue.count == 1 && queue.items.map(\.task.title) == ["Move DNS"])
        #expect(queue.items[0].mergedAt != nil && queue.items[0].canFinish == true)
        let details: WrapUpDetails = try contract("wrap-up")
        #expect(details.task.title == "Move DNS")
        #expect(details.client?.slug == "acme")
        #expect(details.canFinish && !details.finishOnMerge && !details.agentOnline)
        #expect(details.wrapUp == nil)
        // A pull request pm could not read at GitHub says why, with no details to show.
        let pull = try #require(details.pulls.first)
        #expect(pull.details == nil && pull.problem != nil)
    }

    @Test func tasksDecodeInTheListAndAsOne() throws {
        let tasks: [PMTask] = try contract("tasks")
        #expect(Set(tasks.map(\.title)) == ["Move DNS", "Hero image"])
        let move = try #require(tasks.first { $0.externalId == "acme/site#7" })
        #expect(move.dueDate == "2026-12-20" && move.source == "github" && move.focus)
        #expect(move.hold == nil && move.followUpOn == nil && !move.isWaiting)
        let detail: TaskDetail = try contract("task")
        #expect(detail.task.id == move.id)
        #expect(detail.task.body == "Point the records at the new host.")
        #expect(detail.threadStates.count == 1 && detail.threadStates[0].statusText == "Done" && detail.threadStates[0].link == "https://t3.example.com/thread/abc")
        #expect(detail.threadStates[0].displayTitle == "Agent thread" && detail.threadStates[0].prUrl == "https://github.com/acme/site/pull/9")
        #expect(detail.threadStates[0].prText?.hasPrefix("Pull request #9") == true)
        // A thread pm started was not connected by hand: it has no Disconnect.
        #expect(detail.threadStates[0].manual == false)
        // The pull requests of the page: the agent's, follow-ups included, once each, newest first, with what pm last saw.
        #expect(detail.pulls.map(\.number) == ["#14", "#9"] && detail.pulls.map(\.state) == ["open", "merged"] && detail.pulls[0].checkedAt != nil)
    }

    @Test func aTaskListsEachPullRequestOnce() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let detail = try decoder.decode(TaskDetail.self, from: Data(##"""
        {"id":1,"title":"Fix","source":"github","state":"active","focus":false,"kind":"issue","pr_url":"https://github.com/acme/site/pull/9",
         "pr_status":{"checks":"passing","review":"approved"},
         "pull_requests":[{"id":2,"title":"PR 9","source":"github","state":"open","focus":false,"kind":"pr","url":"https://github.com/acme/site/pull/9","updated_at":"2026-01-03T00:00:00Z","pr_status":{"checks":"passing","review":"approved"}},
                          {"id":3,"title":"PR 12","source":"github","state":"open","focus":false,"kind":"pr","url":"https://github.com/acme/site/pull/12","updated_at":"2026-01-03T00:00:00Z"}],
         "thread_states":[{"id":1,"thread_id":"a","pr_url":"https://github.com/acme/site/pull/9","pr_state":"open","checked_at":"2026-01-02T00:00:00Z"},
                          {"id":2,"thread_id":"b","pr_url":"https://github.com/acme/site/pull/5","pr_state":"merged","checked_at":"2026-01-01T00:00:00Z"},{"id":3,"thread_id":"c"}]}
        """##.utf8))
        #expect(detail.pulls.map(\.number) == ["#9", "#5", "#12"])
        #expect(detail.pulls.map(\.state) == ["open", "merged", "open"])
        #expect(detail.pulls[0].checkedAt == "2026-01-02T00:00:00Z" && detail.pulls[0].status?.review == "approved" && detail.pulls[2].checkedAt == "2026-01-03T00:00:00Z")
    }

    @Test func aThreadsFollowUpPullRequestsAreListedNewestFirst() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let detail = try decoder.decode(TaskDetail.self, from: Data(##"""
        {"id":1,"title":"Fix","source":"github","state":"active","focus":false,"kind":"issue",
         "thread_states":[{"id":1,"thread_id":"a","pr_url":"https://github.com/acme/site/pull/9","pr_state":"merged","checked_at":"2026-01-02T00:00:00Z",
                           "pulls":[{"url":"https://github.com/acme/site/pull/14","state":"open"},{"url":"https://github.com/acme/site/pull/9","state":"merged"}]}]}
        """##.utf8))
        #expect(detail.pulls.map(\.number) == ["#14", "#9"])
        #expect(detail.pulls.map(\.state) == ["open", "merged"])
    }

    @Test func projectsAndClientsDecode() throws {
        let projects: [Project] = try contract("projects")
        #expect(projects.map(\.slug) == ["site"])
        let project: ProjectDetail = try contract("project")
        #expect(project.project.name == "Site")
        let clients: [Client] = try contract("clients")
        #expect(clients.map(\.slug) == ["acme"])
        let client: ClientDetail = try contract("client")
        #expect(client.client.slug == "acme" && client.projects.map(\.slug) == ["site"])
    }

    @Test func searchSyncAccountsAndThePulseDecode() throws {
        let found: SearchResults = try contract("search")
        #expect(found.tasks.map(\.title) == ["Move DNS"])
        let runs: [SyncRun] = try contract("sync")
        #expect(!runs.isEmpty)
        let accounts: Accounts = try contract("accounts")
        #expect(accounts.accounts.map(\.login) == ["octo"])
        let pulse: Pulse = try contract("pulse")
        #expect(!pulse.version.isEmpty)
        #expect(pulse.updateStatus == .current && pulse.latestRelease == nil)
    }

    @Test func thisBuildIsInStepWithTheServerLevelsTheContractsWereMadeAt() throws {
        struct Levels: Decodable { var apiLevel: Int; var minClientLevel: Int }
        let levels: Levels = try contract("client-level")
        #expect(UpdateStatus.clientLevel >= levels.minClientLevel, "the server would refuse this build: raise UpdateStatus.clientLevel")
        #expect(UpdateStatus.clientLevel == levels.apiLevel, "api_level changed: update UpdateStatus.clientLevel (and the CLI's) with it")
    }

    @Test func aServerAheadOfThisBuildSaysToUpdateAndOneBeyondTheMinimumRefuses() {
        #expect(UpdateStatus.of(apiLevel: 3, minClientLevel: 1, clientLevel: 3) == .current)
        #expect(UpdateStatus.of(apiLevel: nil, minClientLevel: nil, clientLevel: 1) == .current)
        #expect(UpdateStatus.of(apiLevel: 3, minClientLevel: 1, clientLevel: 2) == .available)
        #expect(UpdateStatus.of(apiLevel: 3, minClientLevel: 3, clientLevel: 2) == .required)
        #expect(UpdateStatus.required.message != nil && UpdateStatus.current.message == nil)
    }
}

extension ContractTests {
    @Test func artifactsDecodeAndGroupByWhereTheyCameFrom() throws {
        let found: TaskArtifacts = try contract("artifacts")
        #expect(found.problem == nil && found.images.count == 1 && found.links.count == 1)
        #expect(found.images[0].from == "thread" && found.images[0].alt == "Desktop")
        #expect(found.links[0].title == "Design" && found.links[0].host == "figma.example.com")
        let mixed = try JSONDecoder().decode(TaskArtifacts.self, from: Data(##"{"artifacts":[{"kind":"image","url":"https://c.example.com/1.png","alt":"A","from":"pull_request","link":"https://github.com/acme/site/pull/9"},{"kind":"image","url":"https://c.example.com/2.png","alt":null,"from":"thread","link":"https://t3.example.com/t"},{"kind":"link","url":"https://www.example.org/x","title":"","from":"pull_request","link":"https://github.com/acme/site/pull/9"},{"kind":"image","url":"https://c.example.com/3.png","alt":"","from":"pull_request","link":"https://github.com/acme/site/pull/9"}],"problem":"Bad gateway"}"##.utf8))
        #expect(mixed.pictures(from: "pull_request", link: "https://github.com/acme/site/pull/9").count == 2 && mixed.pictures(from: "thread", link: "https://t3.example.com/t").count == 1)
        #expect(mixed.pictures(from: "thread", link: nil).isEmpty && mixed.problem == "Bad gateway")
        #expect(mixed.links.count == 1 && mixed.links[0].host == "example.org")
    }

    @Test func anAgentsQuestionDecodesAsACard() throws {
        let detail: TaskDetail = try contract("task-asked")
        let question = try #require(detail.threadStates.first?.openQuestion)
        #expect(question.title == "Keep the wide hero?" && question.options?.first?.recommended == true && question.images?.count == 1)
    }

    @Test func aBeforeGoesBesideItsAfter() {
        let paired = { (alts: [String]) in CaptionedPicture.paired(alts.map { CaptionedPicture(url: $0, alt: $0) }).map { $0.map(\.alt) } }
        #expect(paired(["After: list", "Before: form", "Before: list", "After: form", "Phone"]) == [["Before: list", "After: list"], ["Before: form", "After: form"], ["Phone"]])
        #expect(paired(["Before", "After the change"]) == [["Before", "After the change"]])
        #expect(paired(["Before: a", "Before: b"]) == [["Before: a"], ["Before: b"]])
        #expect(CaptionedPicture(url: "u", alt: "image").caption.isEmpty)
    }

    @Test func aLinkPreviewDecodesWithMissingParts() throws {
        let card = try JSONDecoder().decode(LinkPreview.self, from: Data(##"{"url":"https://example.com/p","title":"Hello","description":null,"image":"https://example.com/i.png","site":null}"##.utf8))
        #expect(card.title == "Hello" && card.description == nil && card.image == "https://example.com/i.png" && card.unavailable == nil)
        let empty = try JSONDecoder().decode(LinkPreview.self, from: Data(##"{"url":"https://example.com/p","title":null,"description":null,"image":null,"site":null,"unavailable":true}"##.utf8))
        #expect(empty.unavailable == true && empty.title == nil)
    }

    @Test func agentRunsDecode() throws {
        let runs: [AgentRun] = try contract("runs")
        #expect(runs.map(\.outcome) == ["failed", "merged"])
        let merged = try #require(runs.first { $0.outcome == "merged" })
        #expect(merged.who == "T3 Code · gpt-5.5" && merged.thread?.prUrl == "https://github.com/acme/site/pull/9")
        #expect(runs[0].outcomeText == "Did not start" && runs[0].who == "Claude Code")
        let stats: AgentRunStats = try contract("agent-runs")
        #expect(stats.runs == 2 && stats.merged == 1 && stats.recent.count == 2)
        #expect(stats.byApp.map(\.id).sorted() == ["claude", "t3"])
        #expect(stats.summary == "2 runs, 1 ended in a merged pull request (50% of the 2 that were followed).")
        #expect(stats.byModel.first { $0.model == "gpt-5.5" }?.mergedText == "1 of 1 merged")
    }
}

extension ContractTests {
    @Test func notificationsAndTheirSettingsDecode() throws {
        let inbox: NotificationInbox = try contract("notifications")
        #expect(inbox.unseen == 1 && inbox.latestId == 1)
        let item = try #require(inbox.notifications.first)
        #expect(item.kind == "review_requested" && item.title == "Review requested: Add search" && item.unseen)
        #expect(NotificationLink.target(item.url) == .external(URL(string: "https://github.com/acme/site/pull/12")!))
        let settings: NotificationSettings = try contract("notification-settings")
        #expect(settings.channel == "neither" && settings.channels == ["neither", "push", "email", "both"])
        #expect(settings.eventTypes.map(\.key) == ["review_requested", "mention", "pr_update", "overdue", "assigned", "agent", "source", "retainer", "plan"])
        // The snake_case conversion renames the events' keys too, and `isOn` still finds each by the server's own name.
        #expect(settings.eventTypes.map { settings.isOn($0.key) } == [true, true, true, true, false, true, true, true, true])
        #expect(!settings.digest && settings.digestTime == "08:00" && settings.quietHours && settings.quietStart == "21:00" && settings.quietEnd == "07:00")
        #expect(settings.devices.isEmpty && !settings.pushAvailable && settings.deliveryError == nil)
    }
}

extension ContractTests {
    @Test func overbookedDaysDecode() throws {
        let report: CapacityReport = try contract("capacity")
        let warning = try #require(report.warnings.first)
        #expect(report.warnings.count == 1 && warning.kind == "day" && warning.day == "2030-06-13")
        #expect(warning.message == "Jun 13 has 7h planned in a 6h day, and 2 tasks are due that week.")
        #expect(warning.canMove && warning.overMinutes == 60 && warning.moves.first?.title == "Review the footer")
        #expect(warning.action == "Push 1 task (1h) to Jun 14")
    }
}

extension ContractTests {
    @Test func aRetainerBizCannotReadDecodes() throws {
        let retainer: Retainer = try contract("retainer")
        #expect(retainer.configured && !retainer.available && retainer.reason == "Tie this client to a Biz client to read its time")
        #expect(retainer.hours == 20 && retainer.periodName == "month")
    }

    @Test func aRetainerBizAnsweredForDecodesAndSaysHowItStands() throws {
        let json = ##"{"configured":true,"available":true,"hours":20,"period":"weekly","period_start":"2026-12-07","period_end":"2026-12-13","used_minutes":1080,"retainer_minutes":1200,"billable_minutes":960,"percent":90,"elapsed_percent":60,"expected_minutes":720,"projected_minutes":1800,"pace":"ahead","over":false,"message":"x"}"##
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let retainer = try decoder.decode(Retainer.self, from: Data(json.utf8))
        #expect(retainer.available && retainer.paceLabel == "Ahead of pace" && retainer.periodName == "week")
        #expect(Retainer.duration(retainer.usedMinutes ?? 0) == "18h" && Retainer.duration(390) == "6h 30m" && Retainer.duration(45) == "45m")
        #expect([0, 10, 14, 15, 44, 45, 257, 600, 615].map(Retainer.halfHours) == ["0h", "0h", "0h", "0.5h", "0.5h", "1h", "4.5h", "10h", "10.5h"])
        let clients: [Client] = try contract("clients")
        #expect(clients[0].retainerHours == nil && clients[0].retainerPeriod == "monthly")
    }
}

extension ContractTests {
    @Test func theRetainersOverviewDecodesWithTheClientBeside() throws {
        let overview: RetainerOverview = try contract("retainers")
        let item = try #require(overview.items.first)
        #expect(overview.items.count == 1 && item.client == "acme" && item.clientName == "Acme" && item.clientId == 1 && item.clientColor == nil && item.warning == nil)
        #expect(item.retainer.configured && !item.retainer.available && item.retainer.reason == "Tie this client to a Biz client to read its time")
        #expect(item.retainer.hours == 20 && item.retainer.periodName == "month")
    }
}
