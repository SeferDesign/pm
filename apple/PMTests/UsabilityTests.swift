import Foundation
import Testing
@testable import PM

/// The logic behind the usability changes: ordering, dropping, what comes next, drafts and the small parsers.
struct UsabilityTests {
    private func task(_ id: Int, _ title: String = "Task", due: String? = nil, priority: String? = nil) -> PMTask {
        PMTask(id: id, title: title, source: "markdown", state: "open", priority: priority, dueDate: due, focus: false)
    }

    private func defaults(_ name: String = #function) -> UserDefaults {
        let defaults = UserDefaults(suiteName: "usability.\(name)")!
        defaults.removePersistentDomain(forName: "usability.\(name)")
        return defaults
    }

    @Test func urgentTasksComeByDateThenPriority() {
        let tasks = [task(1, "c"), task(2, "b", due: "2026-12-20"), task(3, "a", priority: "high"), task(4, "d", due: "2026-12-10")]
        #expect(tasks.sorted(by: TaskOrder.urgency).map(\.id) == [4, 2, 3, 1])
        #expect(TaskOrder.next(after: 2, in: [1, 2, 3]) == 3)
        #expect(TaskOrder.next(after: 3, in: [1, 2, 3]) == 2)
        #expect(TaskOrder.next(after: 1, in: [1]) == nil)
    }

    @Test func aDraggedTaskReadsBackFromItsText() {
        for drag in [TaskDrag(id: 7), TaskDrag(id: 8, waiting: true)] { #expect(TaskDrag(text: drag.text) == drag) }
        #expect(TaskDrag(text: "https://example.com/task/7") == nil)
    }

    @Test func recentTasksKeepTheLastFiveOnce() {
        var list: [RecentTasks.Item] = []
        for id in [1, 2, 3, 4, 5, 6, 3] { list = RecentTasks.adding(.init(id: id, title: "\(id)"), to: list) }
        #expect(list.map(\.id) == [3, 6, 5, 4, 2])
    }

    @Test func aMeetingSoonComesBeforeATask() {
        let event = CalendarEvent(key: "e", title: "Call", allDay: false, free: false, days: ["2026-12-14"], location: nil,
                                  startLocal: "2026-12-14T11:00", endLocal: "2026-12-14T11:30", calendar: nil, color: nil, videoUrl: nil)
        func pick(at time: String) -> String {
            switch NextUp.pick(events: [event], tasks: [task(1, due: "2026-12-14")], today: "2026-12-14", now: Clock.minutes(time)) {
            case .meeting: "meeting"
            case .task: "task"
            case nil: "none"
            }
        }
        #expect(pick(at: "09:00") == "task")
        #expect(pick(at: "10:00") == "meeting")
        #expect(pick(at: "11:30") == "task")
    }

    @Test func capacityShowsOnlyOnAWorkingDay() {
        #expect(DayCapacity(day: "2026-12-14", working: true, capacityMinutes: 360, plannedMinutes: 300).text != nil)
        #expect(DayCapacity(day: "2026-12-13", working: false, capacityMinutes: 360, plannedMinutes: 0).text == nil)
    }

    @Test func planningSkipsDaysOff() {
        let off = ["2026-12-25": "Christmas", "2026-12-26": "Holiday"]
        #expect(DaysOff.next(from: "2026-12-25", off: off) == "2026-12-27")
        #expect(DaysOff.next(from: "2026-12-24", off: off) == "2026-12-24")
    }

    @Test func aHandOffDraftIsKeptPerClientOnlyOnceTouched() {
        let store = defaults()
        var draft = HandoffDraft(from: "2026-12-14")
        draft.store("acme", in: store)
        #expect(HandoffDraft.load("acme", from: store) == nil)
        draft.handedTo = "Sam"
        draft.store("acme", in: store)
        #expect(HandoffDraft.load("acme", from: store) == draft)
        #expect(HandoffDraft.load("other", from: store) == nil)
        HandoffDraft.clear("acme", in: store)
        #expect(HandoffDraft.load("acme", from: store) == nil)
    }

    @Test func aMailAddressEscapesItsParts() throws {
        let url = try #require(Mail.url(subject: "A + B", body: "Hi there\nBye & thanks"))
        #expect(url.absoluteString == "mailto:?subject=A%20%2B%20B&body=Hi%20there%0ABye%20%26%20thanks")
    }

    @Test func attendeesAreSuggestedForWhatIsBeingTyped() {
        let past = [PastAttendee(name: "Ana Ruiz", email: "ana@example.com"), PastAttendee(name: "Bo Lin", email: "bo@example.com")]
        #expect(MeetingAttendees.typing("Ana Ruiz, bo") == "bo")
        #expect(MeetingAttendees.suggestions(for: "Ana Ruiz, ", from: past).map(\.label) == ["Bo Lin"])
        #expect(MeetingAttendees.suggestions(for: "an", from: past).map(\.label) == ["Ana Ruiz"])
        #expect(MeetingAttendees.adding(past[1], to: "Ana Ruiz, bo") == "Ana Ruiz, Bo Lin")
        #expect(MeetingAttendees.adding(past[1], to: "Cy") == "Cy, Bo Lin")
    }

    @Test func aDroppedTextFileJoinsTheBrief() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let notes = folder.appending(path: "notes.md"), other = folder.appending(path: "photo.png")
        try "A new shop".write(to: notes, atomically: true, encoding: .utf8)
        try "no".write(to: other, atomically: true, encoding: .utf8)
        #expect(BriefFile.text(at: other) == nil)
        let brief = BriefFile.adding([notes, other], to: "Email:")
        #expect(brief.hasPrefix("Email:") && brief.contains("A new shop") && !brief.contains("\nno"))
    }

    @Test func followUpsStillToComeAndHowLongTheyHaveWaited() {
        var waiting = task(1)
        waiting.state = "waiting"
        waiting.followUpOn = "2026-12-20"
        #expect(WaitingSweep.upcoming([waiting, task(2)], today: "2026-12-14").map(\.id) == (waiting.isWaiting ? [1] : []))
        let now = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 14, hour: 12))!
        #expect(WaitingSweep.waitingText(since: "2026-12-02T12:00:00.000Z", now: now) == "Waiting 12 days")
        #expect(WaitingSweep.waitingText(since: nil) == nil)
    }

    @Test func agentRunsAskForTheirFilterAndGroupByDay() {
        var filter = AgentRunFilter()
        #expect(!filter.isActive)
        #expect(filter.query(days: 7) == ["days": "7", "limit": "30"])
        filter.outcome = "failed"
        #expect(filter.isActive && filter.query(days: 7)["outcome"] == "failed")
    }

    @Test func aClientThatExistsIsFoundByNameOrSlug() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let client = try decoder.decode(Client.self, from: Data(#"{"id":1,"slug":"acme-co","name":"Acme & Co"}"#.utf8))
        func found(_ name: String) -> Int? {
            var draft = ClientDraft()
            draft.name = name
            return draft.existing(in: [client])?.id
        }
        #expect(found("acme & co") == 1)
        #expect(found("Acme Co") == 1)
        #expect(found("Other") == nil)
    }

    @Test func onlyAHeadingIsAnUnwrittenNote() {
        #expect(NoteChecklist.isUnwritten("# Untitled\n\n"))
        #expect(!NoteChecklist.isUnwritten("# Call\nAsk about hosting"))
    }

    @Test func settingsSearchFindsTheTopic() {
        #expect(SettingsPane.matching("calendar").first == .planning)
        #expect(SettingsPane.matching("theme").first == .general)
        #expect(SettingsPane.matching("notifications settings").first == .notifications)
        #expect(SettingsPane.matching("zzz").isEmpty)
        #expect(SettingsPane.matching("") == SettingsPane.allCases)
    }

    @Test func workingHoursAreReadAsTheApiSendsThem() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let json = Data(#"{"work_start":"09:00","work_end":"17:00","workdays":[1,2],"breaks":[{"label":"Lunch","start":"12:00","end":"13:00"}],"buffer_minutes":5,"default_task_minutes":30,"task_minutes_min":15,"task_minutes_max":120,"min_block_minutes":25,"max_block_minutes":120,"max_focus_minutes":360}"#.utf8)
        #expect(try decoder.decode(WorkHours.self, from: json).breaks.first?.label == "Lunch")
        #expect(try decoder.decode(BlockSizes.self, from: json).maxFocusMinutes == 360)
    }

    @Test func needsMeCarriesTheQuestionAndResult() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let question = try decoder.decode(Attention.Question.self, from: Data(#"{"thread_id":"t1","title":"Which host?","options":[{"label":"A"}]}"#.utf8))
        #expect(question.thread(taskID: 9).id == -9 && question.thread(taskID: 9).question?.options?.count == 1)
        #expect(try decoder.decode(Attention.Result.self, from: Data(#"{"text":"Done","action":"mark_done"}"#.utf8)).action == "mark_done")
    }
}
