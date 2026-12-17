import Foundation
import Testing
@testable import PM

struct ProjectTimelineTests {
    private func project(_ json: String) throws -> Project {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(Project.self, from: Data(json.utf8))
    }

    private func sample() throws -> Project {
        try project("""
        {"id":1,"slug":"site","name":"Site","client_slug":"acme","start_date":"2026-10-01","target_date":"2026-12-31","own_target_date":null,"target_date_source":"linear",
         "milestones":[{"id":4,"name":"Alpha","date":"2026-11-01","source":"pm"},{"id":null,"name":"v2","date":"2026-12-15","source":"github","url":"https://github.com/o/r/milestone/2"}],
         "progress":{"done":5,"open":3,"total":8,"percent":63}}
        """)
    }

    @Test func aProjectReadsItsTimelineFromTheServer() throws {
        let project = try sample()
        #expect(project.targetDate == "2026-12-31")
        #expect(project.ownTargetDate == nil)
        #expect(project.milestones?.map(\.isOwn) == [true, false])
        #expect(project.progress?.percent == 63)
        // An older server says nothing of it.
        let bare = try self.project(#"{"id":2,"slug":"b","name":"B"}"#)
        #expect(bare.targetDate == nil && bare.milestones == nil && bare.progress == nil)
        #expect(!Timeline.hasTimeline(bare))
    }

    @Test func projectsShareASpanThatHoldsTodayAndEveryMark() throws {
        let project = try sample()
        let span = Timeline.span([project], today: "2026-11-20")
        #expect(span.start == "2026-10-01" && span.end == "2026-12-31")
        #expect(Timeline.position(of: "2026-10-01", in: span) < Timeline.position(of: "2026-11-20", in: span))
        #expect(Timeline.position(of: "2026-12-31", in: span) < 1)
        // Today past the target still widens it, so a late project shows where we are.
        #expect(Timeline.span([project], today: "2027-02-01").end == "2027-02-01")
    }

    @Test func aLineEndsOnItsTargetAndSaysHowMuchOfItIsBehindUs() throws {
        let project = try sample()
        let span = Timeline.span([project], today: "2026-11-20")
        let line = Timeline.line(project, span: span, today: "2026-11-20")
        #expect(line.marks.map(\.name) == ["Alpha", "v2", "Target"])
        #expect(line.marks.last?.kind == .target)
        #expect(line.to == line.marks.last?.position)
        #expect(line.passed == 55)
        #expect(Timeline.line(project, span: span, today: "2027-01-05").passed == 100)
        #expect(Timeline.line(project, span: span, today: "2026-09-01").passed == 0)
    }

    @Test func theWordsSayWhenItIsDueHowFarAlongItIsAndWhereTheDateCameFrom() throws {
        var project = try sample()
        #expect(Timeline.summary(project, today: "2026-12-17") == "Due Dec 31 (in 14 days)")
        #expect(Timeline.summary(project, today: "2026-12-31") == "Due today")
        #expect(Timeline.summary(project, today: "2027-01-01") == "Was due yesterday (1 day ago)")
        #expect(Timeline.progressText(project.progress) == "5 of 8 done")
        #expect(Timeline.progressText(ProjectProgress(done: 0, open: 0, total: 0, percent: nil)) == nil)
        #expect(Timeline.sourceText(project) == "from Linear")
        project.targetDateSource = "pm"
        #expect(Timeline.sourceText(project) == nil)
    }

    @Test func theFormSendsTheOwnDateAndClearsItWhenEmpty() throws {
        var draft = ProjectDraft(try sample())
        // The date a source gave is not pm's own: the form starts empty and sends null.
        #expect(draft.targetDate == "")
        if case .null? = draft.body(creating: false)["target_date"] {} else { Issue.record("target_date should be null") }
        draft.targetDate = "2026-12-24"
        if case .string(let day)? = draft.body(creating: false)["target_date"] { #expect(day == "2026-12-24") } else { Issue.record("target_date was not sent") }
    }
}
