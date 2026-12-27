import SwiftUI
import Testing
@testable import PM

struct AppearanceTests {
    @Test func theSystemIsTheDefault() {
        #expect(AppearanceMode.stored(nil) == .system)
        #expect(AppearanceMode.stored("nonsense") == .system)
        #expect(AppearanceMode.stored("light") == .light)
        #expect(AppearanceMode.stored("dark") == .dark)
    }

    @Test func onlyLightAndDarkForceAScheme() {
        #expect(AppearanceMode.light.colorScheme == .light)
        #expect(AppearanceMode.dark.colorScheme == .dark)
        #expect(AppearanceMode.system.colorScheme == nil)
        #expect(AppearanceMode.allCases.map(\.title) == ["Light", "Dark", "System"])
    }
}

struct AppIconChoiceTests {
    @Test func theSystemIconIsTheDefault() {
        #expect(AppIconChoice.stored(nil) == .system)
        #expect(AppIconChoice.stored("nonsense") == .system)
        #expect(AppIconChoice.stored("light") == .light)
        #expect(AppIconChoice.stored("dark") == .dark)
    }

    @Test func onlyAFixedIconNamesAnAlternate() {
        #expect(AppIconChoice.system.alternateName == nil)
        #expect(AppIconChoice.light.alternateName == "IconLight")
        #expect(AppIconChoice.dark.alternateName == "IconDark")
        #expect(AppIconChoice.allCases.map(\.title) == ["System", "Light", "Dark"])
    }

    @Test func aFixedIconHasAPictureInTheCatalog() {
        #expect(AppIconChoice.system.assetName == nil)
        for choice in [AppIconChoice.light, .dark] {
            let name = choice.assetName ?? ""
            #if os(macOS)
            #expect(NSImage(named: name) != nil)
            #else
            #expect(UIImage(named: name) != nil)
            #endif
        }
    }
}

struct LunchSettingsTests {
    private func decode(_ json: String) throws -> LunchSettings {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(LunchSettings.self, from: Data(json.utf8))
    }

    @Test func lunchIsReadFromThePlanningSettingsAndDefaultsWhenAnOlderServerLeavesItOut() throws {
        let set = try decode(#"{"lunch_minutes":45,"lunch_start":"11:00","lunch_end":"13:30","work_start":"08:00"}"#)
        #expect(set.lunchMinutes == 45)
        #expect(Clock.minutes(set.lunchStart) == 660)
        #expect(Clock.minutes(set.lunchEnd) == 810)
        let none = try decode("{}")
        #expect(none == LunchSettings())
        #expect(none.lunchMinutes == 30 && none.lunchStart == "10:00" && none.lunchEnd == "14:00")
    }

    @Test func onlyLunchIsSentWhenItIsChanged() throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        var lunch = LunchSettings()
        lunch.lunchMinutes = 0
        let json = try #require(String(data: encoder.encode(lunch), encoding: .utf8))
        #expect(json.contains("\"lunch_minutes\":0") && json.contains("lunch_start") && json.contains("lunch_end"))
        #expect(!json.contains("work_start"))
    }
}

struct OpenAppsTests {
    @Test func theTerminalAndEditorAreReadFromThePreferencesAndStartAsRexAndZed() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let saved = try decoder.decode(OpenApps.self, from: Data(#"{"collapsed_sections":["system"],"terminal_app":"ghostty","editor_app":"vscode"}"#.utf8))
        #expect([saved.terminalApp, saved.editorApp] == ["ghostty", "vscode"])
        #expect([OpenApps().terminalApp, OpenApps().editorApp] == ["rex", "zed"])
        #expect(OpenApps.terminals.map(\.id) == ["rex", "ghostty", "iterm", "terminal"])
        #expect(OpenApps.editors.map(\.id) == ["zed", "vscode"])
    }
}

struct TaskPreviewTests {
    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    @Test func sourceAndClientAreOffUntilTheServerSaysTheyAreOn() throws {
        #expect(TaskPreview().hidden == [.client, .source])
        let none = try decoder.decode(TaskPreviewPreferences.self, from: Data(#"{"collapsed_sections":[]}"#.utf8))
        #expect(none.preview == TaskPreview())
        let saved = try decoder.decode(TaskPreviewPreferences.self, from: Data(#"{"task_preview":{"agent":true,"pull_request":false,"source":false,"dates":true,"nope":false}}"#.utf8))
        #expect(saved.preview.hidden == [.pullRequest, .source, .client])
        #expect(!saved.preview.shows(.pullRequest) && saved.preview.shows(.agent))
    }

    @Test func anItemIsTurnedOffAndBackOn() {
        let off = TaskPreview().setting(.project, shown: false)
        #expect(!off.shows(.project) && off.shows(.agent))
        #expect(off.setting(.project, shown: true) == TaskPreview())
        #expect(TaskPreview.Item.pullRequest.key == "pull_request")
        #expect(TaskPreview.Item.allCases.map(\.key) == ["agent", "pull_request", "client", "project", "source", "source_logo", "assigned", "dates"])
    }

    @Test func workLeftOnlyInAWorktreeIsAWarningOnTheTaskAndItsThread() throws {
        func task(_ json: String) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"T","source":"github","state":"open","focus":false\#(json)}"#.utf8))
        }
        #expect(try task("").workLeftMark == nil)
        #expect(try task(#","thread_dirty":0,"thread_unpushed":0"#).workLeftMark == nil)
        let both = try #require(try task(#","thread_dirty":3,"thread_unpushed":2"#).workLeftMark)
        #expect(both.text == "3 uncommitted, 2 unpushed")
        #expect(both.badge && both.icon == "triangle-alert")
        #expect(both.tooltip.contains("3 files not committed, 2 commits not pushed"))
        #expect(try task(#","thread_unpushed":1"#).workLeftMark?.text == "1 unpushed")
        #expect(try task(#","thread_dirty":1"#).workLeftMark?.tooltip.contains("1 file not committed") == true)
        // A thread's own row says the same, and says when pm found the thread by its branch.
        let threads = try decoder.decode([TaskThread].self, from: Data(#"[{"id":1,"thread_id":"a","work_dirty":2,"work_unpushed":0,"adopted":true},{"id":2,"thread_id":"b","work_dirty":0,"work_unpushed":0}]"#.utf8))
        #expect(threads[0].workLeft?.short == "2 uncommitted")
        #expect(threads[0].adopted == true)
        #expect(threads[1].workLeft == nil)
    }

    @Test func anAgentAndAPullRequestAreMarkedByIconAndName() throws {
        func task(_ json: String) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"T","source":"github","state":"open","focus":false\#(json)}"#.utf8))
        }
        #expect(try task("").agentMark == nil)
        #expect(try task("").pullRequestMark == nil)
        #expect(try task(#","thread_status":"needs_you""#).agentMark?.text == "Agent needs you")
        #expect(try task(#","thread_status":"working""#).agentMark?.icon == "bot")
        #expect(try task(#","thread_status":"idle""#).agentMark?.text == "Agent idle")
        // What pm found behind T3's status: a command it waits on is not waiting on you; a question is; and an idle thread says for how long.
        let now = try #require(ISO8601DateFormatter.moment("2026-12-15T12:00:00Z"))
        #expect(try task(#","thread_status":"working","thread_reason":"process""#).agentMark(now: now)?.text == "Agent waiting on a process")
        #expect(try task(#","thread_status":"working","thread_reason":"process""#).agentMark(now: now)?.badge == true)
        #expect(try task(#","thread_status":"working","thread_reason":"watch""#).agentMark(now: now)?.text == "Agent watching its pull request")
        #expect(try task(#","thread_status":"working","thread_reason":"watch""#).agentMark(now: now)?.badge == true)
        #expect(try task(#","thread_status":"idle","thread_since":"2026-12-15T09:10:00Z""#).agentMark(now: now)?.text == "Agent idle 2h")
        #expect(try task(#","thread_status":"idle","thread_reason":"question","thread_since":"2026-12-15T11:55:00Z""#).agentMark(now: now)?.text == "Agent asked you 5m")
        #expect(try task(#","thread_status":"idle","thread_since":"2026-12-15T11:59:30Z""#).agentMark(now: now)?.text == "Agent idle")
        #expect(AgentTime.short("2026-12-12T12:00:00Z", now: now) == "3d")
        #expect(AgentTime.short("nonsense", now: now) == nil)
        let thread = try decoder.decode(TaskThread.self, from: Data(#"{"id":1,"status":"idle","reason":"question","status_since":"2026-12-15T09:00:00Z"}"#.utf8))
        #expect(thread.statusText == "Asked you")
        #expect(thread.statusDuration(now: now) == "for 3h")
        // A thread T3 spawned off another on the task says where it came from (SDC-209), by the parent's title when the task has it.
        let spawned = try decoder.decode([TaskThread].self, from: Data(#"[{"id":1,"thread_id":"p","title":"Fix the header"},{"id":2,"thread_id":"c","parent_thread_id":"p"},{"id":3,"thread_id":"d","parent_thread_id":"gone"}]"#.utf8))
        #expect(spawned[0].spawnedText(among: spawned) == nil)
        #expect(spawned[1].spawnedText(among: spawned) == "Spawned from Fix the header")
        #expect(spawned[2].spawnedText(among: spawned) == "Spawned off another thread")
        let failing = try #require(try task(#","pr_count":1,"pr_status":{"checks":"failing","review":"changes_requested"}"#).pullRequestMark)
        #expect(failing.tint == Theme.danger)
        #expect(failing.text == "Pull request open, CI failing, Changes requested")
        let approved = try #require(try task(#","pr_count":2,"pr_status":{"checks":"passing","review":"approved"}"#).pullRequestMark)
        #expect(approved.tint == Theme.success)
        #expect(approved.text.hasPrefix("2 pull requests"))
        let waiting = try #require(try task(#","pr_count":1,"pr_status":{"checks":"passing","review":"review_required"}"#).pullRequestMark)
        #expect(waiting.tint == Theme.tertiary)
        #expect(try task(#","pr_count":1"#).pullRequestMark?.tint == Theme.tertiary)
    }
}
