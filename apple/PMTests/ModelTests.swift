import Foundation
import Testing
@testable import PM

struct ModelTests {
    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    @Test func aSubtaskNamesItsParentAndLinksToItWhenPmHoldsIt() throws {
        let json = #"{"id":2,"title":"Child","source":"linear","state":"open","focus":false,"parent_id":1,"parent_title":"Epic"}"#
        let task = try decoder.decode(PMTask.self, from: Data(json.utf8))
        #expect(task.parentId == 1 && task.parentTitle == "Epic")
        let loose = try decoder.decode(PMTask.self, from: Data(#"{"id":3,"title":"Top","source":"linear","state":"open","focus":false}"#.utf8))
        #expect(loose.parentId == nil && loose.parentTitle == nil)
    }

    @Test func aBackgroundRunSaysWhereItIsAndWhatItDid() throws {
        let detail = try decoder.decode(TaskDetail.self, from: Data(##"""
        {"id":1,"title":"Audit","source":"clickup","state":"open","focus":false,"kind":"task",
         "background_runs":[{"id":9,"action":"research","status":"running","message":null,"reply":false,
                             "steps":[{"at":"2026-12-20T10:00:10.000Z","text":"Searching the web: x"},{"at":"2026-12-20T10:00:40.000Z","text":"Reading example.com"}],
                             "created_at":"2026-12-20T10:00:00.000Z","started_at":"2026-12-20T10:00:05.000Z","finished_at":null},
                            {"id":8,"action":"design","status":"failed","message":"Claude took longer than forty minutes","created_at":"2026-12-19T10:00:00.000Z","started_at":"2026-12-19T10:00:05.000Z","finished_at":"2026-12-19T10:40:05.000Z"}]}
        """##.utf8))
        let running = detail.backgroundRuns[0], failed = detail.backgroundRuns[1]
        #expect(running.isOpen && running.statusText == "Running" && running.nowText == "Reading example.com" && running.kindText == "Research")
        let now = ISO8601DateFormatter.moment("2026-12-20T10:03:25.000Z")!
        #expect(running.duration(now: now) == "3m 20s")
        #expect(!failed.isOpen && failed.kindText == "Design" && failed.nowText == "Claude took longer than forty minutes" && failed.duration() == "40m 00s")
        let queued = BackgroundRun(id: 1, action: "research", status: "queued", createdAt: "2026-12-20T10:00:00.000Z")
        #expect(queued.duration(now: now) == nil && queued.nowText.hasPrefix("pm agent has not picked it up"))
        // A task from an older API has none.
        let older = try decoder.decode(TaskDetail.self, from: Data(#"{"id":2,"title":"Old","source":"github","state":"open","focus":false}"#.utf8))
        #expect(older.backgroundRuns.isEmpty)
    }

    @Test func aMessagesReplyComesBackWithTheLaunchAndOtherOutputIsLeftAlone() throws {
        let replied = try decoder.decode(LaunchState.self, from: Data(##"{"status":"done","message":"The agent replied","result_url":"https://app.t3.codes/threads/e/t","output":{"status":"completed","reply":"All **done**","error":null}}"##.utf8))
        #expect(replied.output?.status == "completed" && replied.output?.reply == "All **done**" && replied.output?.error == nil)
        #expect(replied.resultUrl == "https://app.t3.codes/threads/e/t")
        // An AI answer holds tasks, not a reply; a plain launch holds nothing.
        let ai = try decoder.decode(LaunchState.self, from: Data(##"{"status":"done","output":{"tasks":[{"title":"a"}],"status":3}}"##.utf8))
        #expect(ai.output?.reply == nil && ai.output?.status == nil)
        let plain = try decoder.decode(LaunchState.self, from: Data(##"{"status":"running","output":null}"##.utf8))
        #expect(plain.output == nil)
    }

    @Test func calendarEventsDecodeAndSayWhenTheyAre() throws {
        let found = try decoder.decode(CalendarEvents.self, from: Data(##"{"events":[{"key":"a@1","title":"Standup","all_day":false,"free":false,"days":["2026-12-10"],"location":null,"start":"2026-12-10T09:30:00.000Z","end":"2026-12-10T09:45:00.000Z","start_local":"2026-12-10T09:30","end_local":"2026-12-10T09:45","calendar":"Work","color":"#0b8043","video_url":"https://meet.google.com/x","description":"Agenda: roadmap","attendees":[{"email":"sam@example.com","name":"Sam"},{"email":"kit@example.com","name":null}]},{"key":"b@2","title":"Offsite","all_day":true,"free":false,"days":["2026-12-10","2026-12-11"],"location":"Hobart","start_local":"2026-12-10","end_local":"2026-12-11","calendar":"Personal","color":null,"video_url":null},{"key":"c@3","title":"Release","all_day":false,"days":["2026-12-10","2026-12-11"],"start_local":"2026-12-10T23:00","end_local":"2026-12-11T02:00"}],"problems":[],"zone":"UTC"}"##.utf8))
        let standup = found.events[0], offsite = found.events[1], release = found.events[2]
        let us = Locale(identifier: "en_US")
        #expect(standup.videoUrl == "https://meet.google.com/x")
        #expect(standup.when(on: "2026-12-10", locale: us) == "9:30 AM – 9:45 AM")
        #expect(offsite.when(on: "2026-12-10", locale: us) == "All day, through Dec 11")
        #expect(release.when(on: "2026-12-10", locale: us) == "From 11 PM")
        #expect(release.when(on: "2026-12-11", locale: us) == "Until 2 AM")
        #expect(release.free == nil)
        // The details pane shows the invitation's text and guests; an older server sends neither.
        #expect(standup.description == "Agenda: roadmap")
        #expect(standup.attendees?.map(\.email) == ["sam@example.com", "kit@example.com"])
        #expect(standup.attendees?.first?.name == "Sam" && standup.attendees?.last?.name == nil)
        #expect(offsite.description == nil && offsite.attendees == nil)
    }

    @Test func aTaskSaysWhoOpenedItAndWhatWasLastSaidOnIt() throws {
        let json = ##"{"id":1,"title":"Pricing","source":"github","state":"open","focus":false,"assignees":["dana","sam","kit"],"project_assigned_only":false,"author":"dana","comment_count":3,"last_comment_at":"2026-12-08T09:00:00.000Z","last_comment_by":"sam","last_comment_mine":false,"new_reply":true,"source_estimate_minutes":90}"##
        let task = try decoder.decode(PMTask.self, from: Data(json.utf8))
        #expect(task.author == "dana" && task.shownEstimate == 90)
        #expect(task.assigneeText == "dana, sam +1" && task.showsAssigneesInRow)
        #expect(task.commentChipText == "Reply from sam")
        #expect(task.lastCommentText?.hasPrefix("Last comment by sam, ") == true)
        #expect(task.sourceFactsText?.hasPrefix("Opened by dana · Last comment by sam") == true)
        // Yours alone on a project that reads only what is yours says nothing; your own comment says "you"; a source that does not count says "Comment".
        var mine = task
        mine.assignees = ["rob"]; mine.projectAssignedOnly = true; mine.newReply = false; mine.lastCommentMine = true; mine.commentCount = nil
        #expect(!mine.showsAssigneesInRow && mine.commentChipText == "Comment" && mine.lastCommentText?.hasPrefix("Last comment by you, ") == true)
        mine.state = "done"
        #expect(mine.commentChipText == nil)
        let bare = try decoder.decode(PMTask.self, from: Data(##"{"id":2,"title":"Old","source":"linear","state":"open","focus":false}"##.utf8))
        #expect(bare.commentChipText == nil && bare.assigneeText == nil && bare.sourceFactsText == nil && bare.shownEstimate == nil)
    }

    @Test func aParentSaysHowFarAlongItIsByItsSourcesOwnCount() throws {
        let json = ##"{"id":1,"title":"Epic","source":"github","state":"open","focus":false,"children_done":3,"children_total":5}"##
        let task = try decoder.decode(PMTask.self, from: Data(json.utf8))
        #expect(task.childrenDone == 3 && task.childrenTotal == 5)
        #expect(task.progress == TaskProgress(done: 3, total: 5, title: "3 of 5 sub-issues done") && task.progress?.text == "3 of 5" && task.progress?.complete == false)
        var other = task
        other.source = "clickup"
        #expect(other.progress?.title == "3 of 5 checklist items done")
        other.source = "jira"
        #expect(other.progress?.title == "3 of 5 subtasks done")
        other.source = "bitbucket"
        #expect(other.progress?.title == "3 of 5 parts done")
        // Never more done than there are; complete when all are; nothing for a finished task or no count.
        other.childrenDone = 9
        #expect(other.progress?.text == "5 of 5" && other.progress?.complete == true)
        other.state = "done"
        #expect(other.progress == nil)
        other.state = "open"; other.childrenTotal = nil
        #expect(other.progress == nil)
        let bare = try decoder.decode(PMTask.self, from: Data(##"{"id":2,"title":"Old","source":"linear","state":"open","focus":false}"##.utf8))
        #expect(bare.progress == nil)
    }

    @Test func needsMyAttentionListsMentionsAndRepliesAndSkipsWhatItDoesNotKnow() throws {
        let json = ##"{"count":3,"sections":[{"key":"mentions","title":"Mentioned you","items":[{"kind":"mention","key":"mention:github:1:x","mention":{"key":"github:1:x","source":"github","ref":"acme/site#7","title":"Footer","url":"https://github.com/acme/site/issues/7","by":"dana","excerpt":"Can you look?","at":"2026-12-08T09:00:00.000Z"}}]},{"key":"replies","title":"New replies","items":[{"kind":"task","key":"task:2","task":{"id":2,"title":"Waiting","source":"linear","state":"open","focus":false,"new_reply":true}}]},{"key":"later","title":"Something new","items":[{"kind":"unheard-of","key":"x"}]}]}"##
        let found = try decoder.decode(Attention.self, from: Data(json.utf8))
        #expect(found.sections.map(\.key) == ["mentions", "replies", "later"])
        let mention = try #require(found.sections[0].mentions.first)
        #expect(mention.summary == "by dana · Can you look?" && mention.ref == "acme/site#7" && mention.id == "github:1:x")
        #expect(found.sections[0].tasks.isEmpty && found.sections[1].tasks.map(\.id) == [2] && found.sections[2].mentions.isEmpty)
        #expect(found.tasks.map(\.id) == [2])
    }

    @Test func aPullRequestDecodesWithItsChecksReviewersAndOpenComments() throws {
        let found = try decoder.decode(PullRequestDetails.self, from: Data(##"{"repo":"acme/site","number":9,"title":"Fix the footer","url":"https://github.com/acme/site/pull/9","draft":false,"head_ref":"SDC-1-fix","base_ref":"main","state":"open","author":"rob","body":"Fixes #1","created_at":"2026-12-01T10:00:00.000Z","merged_at":null,"closed_at":null,"additions":12,"deletions":3,"changed_files":2,"commit_count":3,"labels":["bug"],"reviewers":[{"name":"sam","state":"changes_requested"},{"name":"lee","state":"requested"}],"checks":[{"name":"lint","state":"passing","url":null,"suite_id":1},{"name":"test","state":"failing","url":"https://ci.example.com/test","suite_id":2},{"name":"e2e","state":"pending","url":null,"suite_id":3}],"threads":[{"path":"src/footer.js","line":12,"outdated":false,"comments":[{"author":"sam","body":"Breaks on mobile."}]},{"path":null,"line":null,"outdated":false,"comments":[]}],"pr_checks":"failing","pr_review":"changes_requested","pr_mergeable":"conflicting","pr_threads":1,"pr_head_ref":"SDC-1-fix"}"##.utf8))
        #expect(found.stateText == "Open" && found.isLive && found.happened?.verb == "opened")
        // What needs a look comes first, and the checks add up in words.
        #expect(found.checksByNeed.map(\.name) == ["test", "e2e", "lint"])
        #expect(found.checkSummary == "1 failing, 1 running, 1 passing")
        #expect(found.reviewers?.map(\.text) == ["Requested changes", "Review requested"])
        #expect(found.threads?.map(\.place) == ["src/footer.js:12", "General"])
        #expect(found.standing.problemTexts == ["CI failing", "Changes requested", "Merge conflict", "1 open comment"])
        // A merged one is no longer live, whatever its checks said, and a draft says so.
        let merged = try decoder.decode(PullRequestDetails.self, from: Data(##"{"number":9,"title":"x","url":"u","state":"merged","draft":false,"merged_at":"2026-12-02T10:00:00Z"}"##.utf8))
        #expect(merged.stateText == "Merged" && !merged.isLive && merged.happened?.verb == "merged" && merged.checkSummary.isEmpty)
        let draft = try decoder.decode(PullRequestDetails.self, from: Data(##"{"number":9,"title":"x","url":"u","state":"open","draft":true}"##.utf8))
        #expect(draft.stateText == "Draft")
    }

    @Test func onlyAGitHubPullRequestOpensBesideThePage() {
        #expect(PullRequestRef.readsLive("https://github.com/acme/site/pull/9"))
        #expect(!PullRequestRef.readsLive("https://github.com/acme/site/issues/9"))
        #expect(!PullRequestRef.readsLive("https://bitbucket.org/acme/site/pull-requests/4"))
        #expect(!PullRequestRef.readsLive(nil))
        #expect(PullRequestRef.label("https://github.com/acme/site/pull/9") == "#9")
        #expect(PullRequestRef.label(nil) == "Pull request")
    }

    @Test func commentsDecodeAndSayWhoWroteThemAndWhen() throws {
        let found = try decoder.decode([TaskComment].self, from: Data(##"[{"id":"1","author":"rob","avatar_url":"https://a.example.com/rob.png","body":"First ![image](https://cdn.example.com/a.png)","created_at":"2026-01-01T00:00:00.000Z","updated_at":"2026-01-01T00:00:00.000Z","url":"https://github.com/acme/app/issues/7#issuecomment-1"},{"id":"2","author":null,"avatar_url":null,"body":"","created_at":null,"updated_at":null,"url":null,"message":"Commented on acme/app#7"},{"id":"3","author":"rob","body":"The AI replied","by_ai":true}]"##.utf8))
        #expect(found.map(\.id) == ["1", "2", "3"] && found[0].authorName == "rob" && found[1].authorName == "Someone")
        #expect(found[0].createdDate != nil && found[1].createdDate == nil && found[1].link == nil)
        #expect(found[0].link?.host() == "github.com" && found[1].message == "Commented on acme/app#7")
        #expect(!found[0].isAi && !found[1].isAi && found[2].isAi)
        // What is sent is the Markdown as written.
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let sent = try JSONSerialization.jsonObject(with: encoder.encode(NewTaskComment(body: "Hi"))) as? [String: String]
        #expect(sent == ["body": "Hi"])
    }

    @Test func planningAheadDecodesWithDefaultsAndKeepsWhatTheServerSays() throws {
        // An older server says nothing about it: off, with the usual evenings and Friday afternoon.
        let none = try decoder.decode(PlanAheadSettings.self, from: Data(##"{"work_start":"08:30"}"##.utf8))
        #expect(!none.autoDay && !none.autoWeek && none.autoDayDays == [0, 1, 2, 3, 4] && none.autoDayTime == "17:00" && none.autoWeekDay == 5 && none.autoWeekTime == "15:00")
        let set = try decoder.decode(PlanAheadSettings.self, from: Data(##"{"auto_day":true,"auto_day_days":[4,5],"auto_day_time":"18:30","auto_week":true,"auto_week_day":0,"auto_week_time":"09:00","work_start":"08:30"}"##.utf8))
        #expect(set.autoDay && set.autoDayDays == [4, 5] && set.autoDayTime == "18:30" && set.autoWeek && set.autoWeekDay == 0 && set.autoWeekTime == "09:00")
        // What is sent back uses the API's names.
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let sent = try JSONSerialization.jsonObject(with: encoder.encode(set)) as? [String: Any]
        #expect(sent?["auto_day_days"] as? [Int] == [4, 5] && sent?["auto_week_day"] as? Int == 0)
    }

    @Test func theWeeklyReviewDecodesPerClient() throws {
        let task = ##"{"id":3,"title":"Late one","source":"linear","state":"open","focus":false,"due_date":"2026-12-10"}"##
        let found = try decoder.decode(WeeklyReview.self, from: Data(##"{"totals":{"finished":0,"slipped":1,"active":0,"upcoming":0},"clients":[{"slug":"acme","name":"Acme Co","color":"#336699","finished":[],"slipped":[\##(task)],"active":[],"upcoming":[]}],"markdown":"# Weekly review\n"}"##.utf8))
        #expect(found.totals.slipped == 1)
        #expect(found.clients.map(\.name) == ["Acme Co"])
        #expect(found.clients[0].slipped.map(\.title) == ["Late one"])
    }

    @Test func usageDecodesWithItsLimitsAndSaysHowMuchItCostAsAnEstimate() throws {
        let totals = ##""input_tokens":1200,"output_tokens":90000,"cache_read_tokens":4000000,"cache_creation_tokens":300000,"total_tokens":4391200,"messages":40,"sessions":1,"cost_usd":1.8,"unpriced_tokens":0"##
        let json = ##"{"from":"2026-11-14","to":"2026-12-12","days":30,"estimated":true,"cost_label":"Estimated cost","by":"day","totals":{\##(totals)},"series":[{"period":"2026-12-11",\##(totals)}],"by_model":[{"model":"claude-sonnet-5-5","provider":"claude",\##(totals)}],"by_client":[{"client_id":1,"client_name":"Acme Co","client_slug":"acme",\##(totals)}],"top_tasks":[{"task_id":4,"title":"Fix the footer","client_name":"Acme Co","project_name":"Site",\##(totals)}],"not_tied_to_a_task":{"input_tokens":0,"output_tokens":0,"cache_read_tokens":0,"cache_creation_tokens":0,"total_tokens":0,"messages":0,"sessions":0,"cost_usd":0,"unpriced_tokens":0},"limits":{"claude":{"available":true,"as_of":"2026-12-12T20:00:00.000Z","age_minutes":4,"five_hour":{"percent":32,"resets_at":"2026-12-12T23:00:00.000Z","reset_since":false,"elapsed_percent":70,"projected_percent":46,"pace":"behind","over":false,"message":"Behind pace"},"seven_day":{"percent":null,"resets_at":"2026-12-11T23:00:00.000Z","reset_since":true},"source":"T3 Code provider log"}},"reading":{"available":true,"age_minutes":4,"files":12,"messages":340,"skipped_lines":2,"warnings":["2 lines of Claude Code's logs could not be read"]}}"##
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let usage = try decoder.decode(UsageSummary.self, from: Data(json.utf8))
        #expect(usage.totals.costText == "$1.80" && usage.totals.tokensText == "4.4M" && usage.totals.cachedTokens == 4_300_000)
        #expect(usage.series.first?.period == "2026-12-11" && usage.byModel.first?.model == "claude-sonnet-5-5" && usage.byClient.first?.clientName == "Acme Co")
        #expect(usage.topTasks.first?.taskId == 4 && usage.topTasks.first?.totals.costUsd == 1.8)
        #expect(usage.limits?.claude.fiveHour?.percent == 32 && usage.limits?.claude.sevenDay?.percent == nil && usage.limits?.claudeHighest == 32)
        #expect(usage.limits?.claude.fiveHour?.paceLabel == "Behind pace" && usage.limits?.claude.fiveHour?.elapsedPercent == 70 && usage.limits?.claude.fiveHour?.paceText == "70% of the window is gone; at this pace it ends at 46%." && usage.limits?.claude.sevenDay?.paceLabel == nil)
        #expect(Usage.windowText("Weekly", usage.limits?.claude.sevenDay) == "Weekly: reset since the last reading")
        #expect(usage.reading?.files == 12 && usage.reading?.warnings.count == 1)
        // Tokens with no price are not guessed at: a total made only of them has an unknown cost.
        var unpriced = usage.totals
        unpriced.unpricedTokens = unpriced.totalTokens
        #expect(unpriced.costText == "unknown")
        unpriced.unpricedTokens = 0
        unpriced.costUsd = 0.004
        #expect(unpriced.costText == "<$0.01")
    }

    @Test func aStaleTaskSaysHowLongItHasBeenQuiet() throws {
        let quiet = try decoder.decode(PMTask.self, from: Data(#"{"id":6,"title":"Old","source":"linear","state":"open","focus":false,"idle_days":90}"#.utf8))
        #expect(quiet.idleText == "No activity for 90 days")
        let other = try decoder.decode(PMTask.self, from: Data(#"{"id":7,"title":"Fresh","source":"linear","state":"open","focus":false}"#.utf8))
        #expect(other.idleText == nil)
        let settings = try decoder.decode(StaleSetting.self, from: Data(#"{"stale_days":45}"#.utf8))
        #expect(settings.staleDays == 45)
    }

    @Test func aWaitingTaskCarriesWhoItWaitsOnAndWhenToFollowUp() throws {
        let json = ##"{"id":9,"title":"Logo feedback","source":"linear","state":"active","focus":false,"due_date":"2026-12-01","planned_for":"2026-12-02","hold":"waiting","hold_note":"Dana","hold_since":"2026-12-09T10:00:00.000Z","follow_up_on":"2026-12-18"}"##
        let waiting = try decoder.decode(PMTask.self, from: Data(json.utf8))
        #expect(waiting.isWaiting && !waiting.isInReview)
        // A waiting task's day is its follow-up day, not the planned or due one.
        #expect(waiting.scheduledDay == "2026-12-18")
        #expect(!waiting.followUpDue(today: "2026-12-17") && waiting.followUpDue(today: "2026-12-18"))
        #expect(waiting.waitingText(today: "2026-12-12") == "Waiting on Dana · 3 days · follow up Dec 18")
        #expect(waiting.dueText == "Due Dec 1" && !waiting.isOverdue, "a waiting task is with someone else, so it is not overdue")
        let bare = try decoder.decode(PMTask.self, from: Data(##"{"id":10,"title":"Quote","source":"github","state":"open","focus":false,"due_date":"2026-12-01","hold":"waiting"}"##.utf8))
        #expect(bare.waitingText() == "Waiting" && bare.scheduledDay == nil && !bare.followUpDue())
        let review = try decoder.decode(PMTask.self, from: Data(##"{"id":11,"title":"PR","source":"linear","state":"active","focus":false,"planned_for":"2026-12-02","hold":"in_review"}"##.utf8))
        #expect(review.isInReview && !review.isWaiting && review.scheduledDay == "2026-12-02")
        // A finished task is neither, and an older server says nothing about it.
        let done = try decoder.decode(PMTask.self, from: Data(##"{"id":12,"title":"x","source":"github","state":"done","focus":false,"hold":"waiting"}"##.utf8))
        #expect(!done.isWaiting)
        let old = try decoder.decode(PMTask.self, from: Data(##"{"id":13,"title":"x","source":"github","state":"open","focus":false,"planned_for":"2026-12-02"}"##.utf8))
        #expect(old.hold == nil && !old.isWaiting && old.scheduledDay == "2026-12-02")
    }

    @Test func theReviewReadsWaitingAndDefaultsItForAnOlderServer() throws {
        let task = ##"{"id":3,"title":"Quote","source":"linear","state":"open","focus":false,"hold":"waiting"}"##
        let found = try decoder.decode(WeeklyReview.self, from: Data(##"{"totals":{"finished":0,"slipped":0,"active":0,"waiting":1,"upcoming":0},"clients":[{"slug":"acme","name":"Acme Co","color":null,"finished":[],"slipped":[],"active":[],"waiting":[\##(task)],"upcoming":[]}],"markdown":""}"##.utf8))
        #expect(found.totals.waiting == 1 && found.clients[0].waiting.map(\.title) == ["Quote"])
        let older = try decoder.decode(WeeklyReview.self, from: Data(##"{"totals":{"finished":0,"slipped":0,"active":0,"upcoming":0},"clients":[{"slug":"acme","name":"Acme Co","color":null,"finished":[],"slipped":[],"active":[],"upcoming":[]}],"markdown":""}"##.utf8))
        #expect(older.totals.waiting == 0 && older.clients[0].waiting.isEmpty)
    }

    @Test func markingATaskSendsWhoAndWhenOnlyWhenGiven() throws {
        func json(_ body: [String: JSONValue]) throws -> [String: Any] { try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any]) }
        let set = try json(AppSession.changeBody(status: "waiting", waitingOn: .some("Dana"), followUpOn: .some("2026-12-18")))
        #expect(set["status"] as? String == "waiting" && set["waiting_on"] as? String == "Dana" && set["follow_up_on"] as? String == "2026-12-18")
        let cleared = try json(AppSession.changeBody(status: "waiting", waitingOn: .some(nil), followUpOn: .some(nil)))
        #expect(cleared["waiting_on"] is NSNull && cleared["follow_up_on"] is NSNull)
        #expect(try json(AppSession.changeBody(status: "in_review")).keys.sorted() == ["status"])
        let again = try json(AppSession.changeBody(followUpOn: .some("2026-12-21"), waitAgain: true))
        #expect(again.keys.sorted() == ["follow_up_on", "wait_again"] && again["wait_again"] as? Bool == true && again["follow_up_on"] as? String == "2026-12-21")
    }

    @Test func theSizesAreXSToXLInMinutesAndAnEstimateGoesToTheServerOrIsCleared() throws {
        #expect(EstimateSize.allCases.map(\.title) == ["XS", "S", "M", "L", "XL"])
        #expect(EstimateSize.allCases.map(\.minutes) == [15, 45, 60, 120, 240])
        #expect([15, 45, 60, 120, 240, 90, nil].map { EstimateSize.of($0)?.title } == ["XS", "S", "M", "L", "XL", nil, nil])
        func json(_ body: [String: JSONValue]) throws -> [String: Any] { try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any]) }
        #expect(try json(AppSession.changeBody(estimateMinutes: .some(120))) as NSDictionary == ["estimate_minutes": 120] as NSDictionary)
        #expect(try json(AppSession.changeBody(estimateMinutes: .some(nil)))["estimate_minutes"] is NSNull)
        #expect(try json(AppSession.changeBody()).isEmpty)
        let snake = JSONEncoder()
        snake.keyEncodingStrategy = .convertToSnakeCase
        let sent = try #require(JSONSerialization.jsonObject(with: snake.encode(NewTaskBody(project: 1, title: "Copy", assignToMe: true, estimateMinutes: 45))) as? [String: Any])
        #expect(sent["estimate_minutes"] as? Int == 45)
        let bare = try #require(JSONSerialization.jsonObject(with: snake.encode(NewTaskBody(project: 1, title: "Copy", assignToMe: true))) as? [String: Any])
        #expect(bare["estimate_minutes"] == nil)
    }

    @Test func aScopeProposalDecodesAndBecomesDraftsGroupedUnderTheirMilestones() throws {
        let json = """
        {"id": 7, "status": "done", "proposal": {
          "project": {"name": "Website", "description": "A new site", "target_date": "2030-03-01"},
          "milestones": [{"name": "Launch", "date": "2030-03-01"}, {"name": "Design", "date": "2030-02-01"}],
          "tasks": [
            {"title": "Wireframes", "body": "Pages", "estimate_minutes": 120, "due_date": "2030-01-20", "milestone": "Design"},
            {"title": "Go live", "body": "", "estimate_minutes": 45, "due_date": null, "milestone": "Launch"},
            {"title": "Loose end", "body": "", "estimate_minutes": null, "due_date": null, "milestone": null}]}}
        """
        let answer = try decoder.decode(ScopeAnswer.self, from: Data(json.utf8))
        #expect(answer.isFinished)
        var drafts = ScopeDrafts(try #require(answer.proposal))
        #expect(drafts.name == "Website" && drafts.hasTarget)
        #expect(drafts.keptMilestones.map(\.name) == ["Design", "Launch"])
        #expect(drafts.groups.map { $0.milestone?.name } == ["Design", "Launch", nil])
        #expect(drafts.summary == "3 tasks · \(Clock.duration(165)) estimated")
        // Unticking a milestone moves its tasks under none; unticking a task leaves it out.
        drafts.milestones[0].include = false
        drafts.tasks[2].include = false
        #expect(drafts.groups.map { $0.milestone?.name } == ["Design", nil])
        #expect(drafts.keptTasks.count == 2)
        #expect(try decoder.decode(ScopeAnswer.self, from: Data(#"{"id": 8, "status": "running"}"#.utf8)).isFinished == false)
    }

    @Test func scopingSendsSnakeCaseAndOnlyWhatItWasGiven() throws {
        let snake = JSONEncoder()
        snake.keyEncodingStrategy = .convertToSnakeCase
        func sent<T: Encodable>(_ value: T) throws -> [String: Any] { try #require(JSONSerialization.jsonObject(with: snake.encode(value)) as? [String: Any]) }
        let ask = try sent(ScopeAskBody(text: nil, noteId: 4, client: "acme", project: nil))
        #expect(ask["note_id"] as? Int == 4 && ask["client"] as? String == "acme" && ask["text"] == nil && ask["project"] == nil)
        let body = ScopeProjectBody(client: "acme", project: nil,
                                    new: .init(name: "Site", description: nil, targetDate: "2030-03-01", place: .init(kind: "same_as", project: 9)),
                                    milestones: [.init(name: "Launch", date: "2030-03-01")])
        let made = try sent(body)
        let new = try #require(made["new"] as? [String: Any])
        #expect(new["target_date"] as? String == "2030-03-01" && new["description"] == nil)
        #expect((new["place"] as? [String: Any])?["kind"] as? String == "same_as")
        #expect((made["milestones"] as? [[String: Any]])?.first?["name"] as? String == "Launch")
    }

    @Test func aSnoozeOffersTimesOfDayAndComesBackAtTheMoment() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Chicago")!
        func at(_ text: String) -> Date { ISO8601DateFormatter.moment(text)! }
        // Thursday, Dec 17, 2026, 10:07 AM in Chicago.
        let thursday = at("2026-12-17T16:07:00Z")
        let choices = SnoozeChoice.choices(now: thursday, calendar: calendar)
        #expect(choices.map(\.key) == ["hour", "later", "evening", "tomorrow", "weekend", "week"])
        let when = Dictionary(uniqueKeysWithValues: choices.map { ($0.key, $0.moment) })
        #expect(when["hour"] == "2026-12-17T17:10:00.000Z" && when["evening"] == "2026-12-18T00:00:00.000Z")
        #expect(when["tomorrow"] == "2026-12-18T15:00:00.000Z" && when["weekend"] == "2026-12-19T15:00:00.000Z" && when["week"] == "2026-12-21T15:00:00.000Z")
        // Friday has no "this weekend" (it is tomorrow), and the evening is left out when it is too near.
        #expect(!SnoozeChoice.choices(now: at("2026-12-18T16:00:00Z"), calendar: calendar).map(\.key).contains("weekend"))
        #expect(!SnoozeChoice.choices(now: at("2026-12-17T22:45:00Z"), calendar: calendar).map(\.key).contains("evening"))
        func json(_ body: [String: JSONValue]) throws -> [String: Any] { try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any]) }
        #expect(try json(AppSession.changeBody(snooze: .some("2026-12-17"), snoozeAt: "2026-12-18T00:00:00.000Z")) as NSDictionary == ["snooze": "2026-12-17", "snooze_at": "2026-12-18T00:00:00.000Z"] as NSDictionary)
        // A snooze to a time is asleep until that moment, even on its day.
        let task = try decoder.decode(PMTask.self, from: Data(##"{"id":8,"title":"Call","source":"linear","state":"open","focus":false,"hold":"waiting","snoozed":true,"follow_up_on":"2026-12-17","snoozed_until":"2026-12-18T00:00:00.000Z"}"##.utf8))
        #expect(task.asleep(on: "2026-12-17", now: at("2026-12-17T23:00:00Z")) && !task.asleep(on: "2026-12-17", now: at("2026-12-18T00:00:01Z")))
        // Sleeping tasks list the soonest to wake first: by day, then time, a day with no time first.
        func sleeper(_ id: Int, _ day: String, _ at: String? = nil) throws -> PMTask {
            let until = at.map { ",\"snoozed_until\":\"\($0)\"" } ?? ""
            return try decoder.decode(PMTask.self, from: Data("{\"id\":\(id),\"title\":\"Call\",\"source\":\"linear\",\"state\":\"open\",\"focus\":false,\"hold\":\"waiting\",\"snoozed\":true,\"follow_up_on\":\"\(day)\"\(until)}".utf8))
        }
        let sleepers = [try sleeper(1, "2026-12-26"), try sleeper(2, "2026-12-20", "2026-12-20T22:00:00.000Z"), try sleeper(3, "2026-12-20", "2026-12-20T14:00:00.000Z"), try sleeper(4, "2026-12-20")]
        #expect(sleepers.sorted(by: PMTask.wakesSooner).map(\.id) == [4, 3, 2, 1])
        let later = try decoder.decode(PMTask.self, from: Data(##"{"id":9,"title":"Call","source":"linear","state":"open","focus":false,"hold":"waiting","snoozed":true,"follow_up_on":"2099-01-01","snoozed_until":"2099-01-01T15:00:00.000Z"}"##.utf8))
        #expect(later.waitingText(today: "2098-12-31").hasPrefix("Snoozed until") && later.isAsleep)
    }

    @Test func aSnoozeSendsItsDayOrNullAndSaysUntilWhen() throws {
        func json(_ body: [String: JSONValue]) throws -> [String: Any] { try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any]) }
        #expect(try json(AppSession.changeBody(snooze: .some("2026-12-20"))) as NSDictionary == ["snooze": "2026-12-20"] as NSDictionary)
        #expect(try json(AppSession.changeBody(snooze: .some(nil)))["snooze"] is NSNull)
        #expect(try json(AppSession.changeBody()).isEmpty)
        func task(_ extra: String) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(##"{"id":8,"title":"Renew the domain","source":"linear","state":"open","focus":false,"hold":"waiting","follow_up_on":"2026-12-20"\##(extra)}"##.utf8))
        }
        let asleep = try task(#","snoozed":true"#)
        #expect(asleep.isSnoozed && asleep.isWaiting && asleep.asleep(on: "2026-12-19") && !asleep.asleep(on: "2026-12-20"))
        #expect(asleep.waitingText(today: "2026-12-19") == "Snoozed until Dec 20" && asleep.waitingText(today: "2026-12-20") == "Snooze ended")
        // Waiting on someone is not a snooze, and a finished task is neither.
        let waiting = try task("")
        #expect(!waiting.isSnoozed && !waiting.asleep(on: "2026-12-19") && waiting.waitingText(today: "2026-12-19").hasPrefix("Waiting"))
        var finished = try task(#","snoozed":true"#)
        finished.state = "done"
        #expect(!finished.isSnoozed)
    }

    @Test func theWrapupDecodesWhatIsLeftOverAndWhy() throws {
        let task = ##"{"id":3,"title":"Late one","source":"linear","state":"open","focus":false,"planned_for":"2026-12-12","client_name":"Acme Co","reason":"planned"}"##
        let found = try decoder.decode(DayWrapup.self, from: Data(##"{"day":"2026-12-12","next_day":"2026-12-14","done":[],"unfinished":[\##(task)],"next_plan":{"id":5,"status":"proposed"},"markdown":"# Wrap-up"}"##.utf8))
        #expect(found.nextDay == "2026-12-14" && found.nextPlan?.id == 5)
        #expect(found.unfinished.map(\.id) == [3])
        #expect(found.unfinished[0].task.title == "Late one" && found.unfinished[0].reasonText == "Planned today")
    }

    @Test func aTaskSomeoneElseAssignedIsNewUntilYouSeeIt() throws {
        let json = { (extra: String) in Data(#"{"id":4,"title":"Fix login","source":"github","state":"open","focus":false,"assigned_by":"Dana","assigned_at":"2026-12-10T04:00:00.000Z"\#(extra)}"#.utf8) }
        let fresh = try decoder.decode(PMTask.self, from: json(""))
        #expect(fresh.isNewlyAssigned && fresh.assignedText.hasPrefix("Assigned by Dana") && fresh.assignedLabel == "Assigned by Dana")
        let seen = try decoder.decode(PMTask.self, from: json(#","assigned_ack_at":"2026-12-10T05:00:00.000Z""#))
        #expect(!seen.isNewlyAssigned && seen.assignedLabel == "Assigned by Dana")
        let unknown = try decoder.decode(PMTask.self, from: Data(#"{"id":5,"title":"Quiet","source":"clickup","state":"open","focus":false,"assigned_at":"2026-12-10T04:00:00.000Z"}"#.utf8))
        #expect(unknown.isNewlyAssigned && unknown.assignedText.hasPrefix("Assigned to you") && unknown.assignedLabel == "Assigned to you")
    }

    @Test func completedTasksDecodeByDay() throws {
        let found = try decoder.decode(CompletedTasks.self, from: Data(#"{"days":{"2026-12-10":[{"id":3,"title":"Shipped","source":"github","state":"done","focus":false,"completed_at":"2026-12-10T04:00:00.000Z"}]},"zone":"UTC"}"#.utf8))
        #expect(found.days["2026-12-10"]?.map(\.title) == ["Shipped"])
        #expect(found.days["2026-12-11"] == nil)
    }

    @Test func upcomingListsEventsBeforeTheTasksOfTheSameDay() {
        let task = PMTask(id: 1, title: "Write", source: "github", state: "open", dueDate: nil, plannedFor: "2026-12-10", focus: false)
        let event = CalendarEvent(key: "a@1", title: "Standup", allDay: false, free: false, days: ["2026-12-10"], location: nil, startLocal: "2026-12-10T09:30", endLocal: "2026-12-10T09:45", calendar: "Work", color: nil, videoUrl: nil)
        let sections = UpcomingScreen.buckets([task], events: [event], today: "2026-12-09")
        let tomorrow = sections.first { $0.title == "Tomorrow" }
        #expect(tomorrow?.events.map(\.event.title) == ["Standup"])
        #expect(tomorrow?.tasks.map(\.id) == [1])
        #expect(sections.first { $0.title == "Today" }?.events.isEmpty == true)
        // An event that is over is not overdue: it is not listed. One still going on today is today's.
        let over = CalendarEvent(key: "b@2", title: "Gone", allDay: false, free: false, days: ["2026-12-01"], location: nil, startLocal: "2026-12-01T09:00", endLocal: "2026-12-01T10:00", calendar: nil, color: nil, videoUrl: nil)
        let going = CalendarEvent(key: "c@3", title: "Going", allDay: true, free: false, days: ["2026-12-08", "2026-12-09"], location: nil, startLocal: "2026-12-08", endLocal: "2026-12-09", calendar: nil, color: nil, videoUrl: nil)
        let later = UpcomingScreen.buckets([], events: [over, going], today: "2026-12-09")
        #expect(later.flatMap(\.events).map(\.event.title) == ["Going"])
        #expect(later.first { $0.title == "Today" }?.events.map(\.day) == ["2026-12-09"])
        #expect(later.first { $0.title == "Overdue" }?.events.isEmpty == true)
    }

    @Test func notesAndTheirSuggestionsDecode() throws {
        let notes = try decoder.decode([PMNote].self, from: Data(##"[{"id":4,"path":"Acme Co/Site/Kickoff.md","title":"Kickoff","hash":"ab","version":2,"deleted":false,"client":{"id":1,"slug":"acme-co","name":"Acme Co","color":"#ff0000"},"project":{"id":7,"name":"Site"},"created_at":"2026-12-09T10:00:00.000Z","updated_at":"2026-12-09T10:00:00.000Z"}]"##.utf8))
        #expect(notes[0].project?.id == 7)
        #expect(notes[0].content == nil)
        #expect(notes[0].editedText != nil)
        let answer = try decoder.decode(NoteSuggestion.self, from: Data(#"{"id":9,"status":"done","note_id":4,"project":{"id":7,"name":"Site","client_slug":"acme-co"},"tasks":[{"title":"Send the quote","body":""}],"message":null}"#.utf8))
        #expect(answer.isFinished)
        #expect(answer.tasks.map(\.title) == ["Send the quote"])
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = String(decoding: try encoder.encode(NoteSaveBody(content: "x", baseVersion: 2)), as: UTF8.self)
        #expect(body.contains("\"base_version\":2"))
    }

    @Test func theAppReadsAgainOnlyWhenThePulseMovesPastTheOneItAlreadyKnows() throws {
        let pulse = try decoder.decode(Pulse.self, from: Data(#"{"version":"ab12.4","viewing":true,"synced_at":null}"#.utf8))
        #expect(pulse.version == "ab12.4")
        // The first look has just read everything, so it is not a change; the same version is not; a later one (or a restart) is.
        #expect(!Pulse.moved(from: nil, to: pulse.version))
        #expect(!Pulse.moved(from: "ab12.4", to: pulse.version))
        #expect(Pulse.moved(from: "ab12.3", to: pulse.version))
        #expect(Pulse.moved(from: "cd34.0", to: pulse.version))
        // A server that holds the question says so; an older one does not.
        #expect(pulse.longPoll == nil)
        #expect(try decoder.decode(Pulse.self, from: Data(#"{"version":"ab12.4","long_poll":true}"#.utf8)).longPoll == true)
        // A server that only reads from the sources (the local stack) says so; one that writes, or an older one, says nothing.
        #expect(pulse.sourcesReadOnly == nil)
        #expect(try decoder.decode(Pulse.self, from: Data(#"{"version":"ab12.4","sources_read_only":true}"#.utf8)).sourcesReadOnly == true)
        #expect(try decoder.decode(Pulse.self, from: Data(#"{"version":"ab12.4","demo_data":true}"#.utf8)).demoData == true)
        #expect(pulse.demoData == nil)
    }

    @Test func syncStatusSaysWhetherTheMacCopyIsInStepWaitingFailingOrNotKept() throws {
        let now = NoteTime.parse("2026-12-09T12:00:00Z")!
        func status(_ json: String) throws -> NotesSyncStatus { try decoder.decode(NotesSyncStatus.self, from: Data(json.utf8)) }
        let last = #"{"at":"2026-12-09T11:50:00Z","ok":true,"summary":"Notes are in step.","conflicts":[]}"#
        #expect(try status(#"{"agent":{"online":false},"last":null,"notes":2,"waiting":null,"conflict_copies":0}"#).line(now: now).tone == .idle)
        #expect(try status(#"{"agent":{"online":false},"last":\#(last),"notes":2,"waiting":0,"conflict_copies":0}"#).line(now: now).tone == .warn)
        #expect(try status(#"{"agent":{"online":true},"last":null,"notes":2,"waiting":null,"conflict_copies":0}"#).line(now: now).tone == .idle)
        let failed = try status(#"{"agent":{"online":true},"last":{"at":"2026-12-09T11:50:00Z","ok":false,"error":"the folder is missing"},"notes":2,"waiting":1,"conflict_copies":0}"#).line(now: now)
        #expect(failed.tone == .bad)
        #expect(failed.text.hasSuffix("the folder is missing"))
        let waiting = try status(#"{"agent":{"online":true},"last":\#(last),"notes":2,"waiting":2,"conflict_copies":1}"#)
        #expect(waiting.line(now: now).tone == .warn)
        #expect(waiting.line(now: now).text.hasPrefix("2 notes are waiting"))
        #expect(waiting.conflictCopies == 1)
        #expect(try status(#"{"agent":{"online":true},"last":\#(last),"notes":2,"waiting":0,"conflict_copies":0}"#).line(now: now).tone == .ok)
    }

    @Test func aNotesOutlineDecodesAndTheMeetingBodyEncodes() throws {
        let outline = try decoder.decode(NoteOutline.self, from: Data(##"{"client":{"id":1,"slug":"acme-co","name":"Acme Co","color":"#ff0000"},"project":null,"projects":[{"id":7,"name":"Site","status":"paused","tasks":[{"id":3,"title":"Hero","external_id":"SDC-1","source":"linear","status":"open","due_date":"2026-12-20","url":null,"project_id":7}]}],"tasks":[{"id":4,"title":"Loose","external_id":"SDC-5","source":"linear","due_date":null}]}"##.utf8))
        #expect(outline.client?.slug == "acme-co")
        #expect(outline.project == nil)
        #expect(outline.projects[0].tasks[0].dueDate == "2026-12-20")
        #expect(outline.tasks[0].externalId == "SDC-5")
        let none = try decoder.decode(NoteOutline.self, from: Data(#"{"client":null,"project":null,"projects":[],"tasks":[]}"#.utf8))
        #expect(none.client == nil)
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = String(decoding: try encoder.encode(NewMeetingBody(client: "acme-co", project: 7, title: nil, date: "2026-12-11")), as: UTF8.self)
        #expect(body.contains("\"client\":\"acme-co\"") && body.contains("\"project\":7") && body.contains("\"date\":\"2026-12-11\""))
    }

    @Test func aNotesSyncMarkIsAConflictCopyWaitingOnTheMacOrNothing() throws {
        func note(_ extra: String) throws -> PMNote { try decoder.decode(PMNote.self, from: Data(#"{"id":1,"path":"A.md","title":"A","version":1\#(extra)}"#.utf8)) }
        #expect(try note("").syncMark == nil)
        #expect(try note(#","mac_sync":"waiting""#).syncMark?.text == "Waiting for Mac")
        #expect(try note(#","mac_sync":"synced""#).syncMark?.tone == .ok)
        #expect(try note(#","mac_sync":"synced","conflict_copy":true"#).syncMark?.text == "Conflict copy")
    }

    @Test func aListedNoteHasASnippetAndADeletedOneSaysWhen() throws {
        let note = try decoder.decode(PMNote.self, from: Data(#"{"id":1,"path":"A.md","title":"A","version":1,"snippet":"We agreed the launch is in March.","deleted_at":"2026-12-09T10:00:00.000Z"}"#.utf8))
        #expect(note.snippet == "We agreed the launch is in March.")
        #expect(note.deletedText?.hasPrefix("deleted") == true)
        let plain = try decoder.decode(PMNote.self, from: Data(#"{"id":2,"path":"B.md","title":"B","version":1}"#.utf8))
        #expect(plain.snippet == nil && plain.deletedText == nil)
    }

    @Test func filesLeftOutOfASyncAreSaidOnTheSyncLine() throws {
        let status = try decoder.decode(NotesSyncStatus.self, from: Data(#"{"agent":{"online":true},"last":{"at":"2026-12-09T10:00:00.000Z","ok":true,"skipped":[{"path":"What's next?.md","reason":"a bad name"},{"path":"Big.md","reason":"it is over 1 MB"}]},"notes":4,"waiting":0,"conflict_copies":0}"#.utf8))
        let line = status.line()
        #expect(line.tone == .warn)
        #expect(line.text == "2 files are not syncing: What's next?.md and 1 more. The other notes are in step.")
        let renamed = String(decoding: try { let encoder = JSONEncoder(); encoder.keyEncodingStrategy = .convertToSnakeCase; encoder.outputFormatting = .sortedKeys; return try encoder.encode(NoteRenameBody(name: "Call", content: "x", baseVersion: 2)) }(), as: UTF8.self)
        #expect(renamed == #"{"base_version":2,"content":"x","name":"Call"}"#)
    }

    @Test func noteTiesDecodeAndRetieSendsNulls() throws {
        let note = try decoder.decode(PMNote.self, from: Data(##"{"id":5,"path":"Acme Co/Site/SDC-19 Plan.md","title":"Plan","version":1,"tie":"task","client":{"id":1,"slug":"acme-co","name":"Acme Co","color":null},"project":{"id":7,"name":"Site"},"task":{"id":3,"title":"Notes","external_id":"SDC-19","source":"linear"}}"##.utf8))
        #expect(note.tieValue == "t:3")
        #expect(note.tieText == "SDC-19 Notes")
        let loose = try decoder.decode(PMNote.self, from: Data(#"{"id":6,"path":"Plan.md","title":"Plan","version":1}"#.utf8))
        #expect(loose.tieValue == "none")
        #expect(loose.tieText == "Standalone")
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let untie = String(decoding: try encoder.encode(NoteTieBody(value: "none")), as: UTF8.self)
        #expect(untie == #"{"client":null,"project":null,"task":null}"#)
        let toProject = String(decoding: try encoder.encode(NoteTieBody(value: "p:7")), as: UTF8.self)
        #expect(toProject == #"{"client":null,"project":7,"task":null}"#)
    }

    @Test func syncHealthAndWebhooksDecode() throws {
        let runs = try decoder.decode([SyncRun].self, from: Data(#"[{"source":"github","ok":false,"item_count":3,"rate_remaining":4812,"rate_limit":5000,"problems":[{"scope":"github:acme/x","name":"Site","message":"Not Found"}]}]"#.utf8))
        #expect(runs[0].problems?.first?.name == "Site")
        #expect(runs[0].allowanceText != nil)
        let hooks = try decoder.decode(WebhookList.self, from: Data(#"{"webhooks":[{"source":"github","secret_set":true,"live":true,"seen_at":"2026-12-09T10:00:00Z","count":1}]}"#.utf8))
        #expect(hooks.webhooks[0].stateText == "live, 1 event so far")
    }

    @Test func aFinishedTaskSaysHowItEnded() throws {
        func task(_ extra: String) throws -> PMTask { try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"x","source":"linear","focus":false\#(extra)}"#.utf8)) }
        let completed = try task(#","state":"done","outcome":"completed","completed_at":"2026-12-10T09:00:00Z""#)
        #expect(completed.isDone && !completed.isNotPlanned && completed.shownState == "done")
        #expect(completed.doneText.hasPrefix("Done"))
        let dropped = try task(#","state":"done","outcome":"not_planned","completed_at":"2026-12-10T09:00:00Z""#)
        #expect(dropped.isDone && dropped.isNotPlanned && dropped.shownState == "dropped")
        #expect(dropped.doneText.hasPrefix("Not planned"))
        let open = try task(#","state":"open","outcome":null"#)
        #expect(!open.isDone && !open.isNotPlanned && open.shownState == "open")
    }

    @Test func aJiraTaskAndAccountDecode() throws {
        let task = try decoder.decode(PMTask.self, from: Data(#"{"id":5,"title":"Fix login","source":"jira","state":"active","focus":false,"external_id":"WEB-12"}"#.utf8))
        #expect(task.sourceName == "Jira")
        #expect(task.sourceIcon == "square-kanban")
        let accounts = try decoder.decode(Accounts.self, from: Data(#"{"accounts":[{"id":3,"provider":"jira","login":"rob@example.com","name":"acme.atlassian.net"}]}"#.utf8))
        #expect(accounts.accounts[0].provider == "jira")
        #expect(accounts.accounts[0].state == .notChecked)
    }

    @Test func anAccountSaysWhetherItWorks() throws {
        let broken = try decoder.decode(AccountCheck.self, from: Data(#"{"account":{"id":3,"provider":"github","login":"octo","disabled":true,"status":"needs_reconnect","status_message":"revoked"},"working":false,"status":"needs_reconnect","message":"revoked"}"#.utf8))
        #expect(broken.account.state == .disabled)
        #expect(broken.working == false)
        let working = try decoder.decode(Account.self, from: Data(#"{"id":4,"provider":"github","login":"octo","disabled":false,"status":"ok","checked_at":"2026-12-12T01:00:00Z"}"#.utf8))
        #expect(working.state == .connected)
        let failing = try decoder.decode(Account.self, from: Data(#"{"id":5,"provider":"linear","login":"x","status":"needs_reconnect","status_message":"gone"}"#.utf8))
        #expect(failing.state == .needsReconnect)
        #expect(failing.statusMessage == "gone")
    }

    @Test func aPullRequestStatusDecodesAndSaysWhatIsWrong() throws {
        let task = try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"Fix footer","source":"github","state":"open","focus":false,"pr_count":1,"pr_status":{"checks":"failing","review":"changes_requested","mergeable":"conflicting","threads":2,"head_ref":"eng-1-fix"}}"#.utf8))
        let status = try #require(task.prStatus)
        #expect(status.checksText == "CI failing")
        #expect(status.reviewText == "Changes requested")
        #expect(status.threadsText == "2 open comments")
        #expect(status.conflictText == "Merge conflict")
        #expect(status.headRef == "eng-1-fix")
        #expect(status.problemTexts == ["CI failing", "Changes requested", "Merge conflict", "2 open comments"])
        #expect(status.needsReview)
        let good = try decoder.decode(PRStatus.self, from: Data(#"{"checks":"passing","review":"approved","mergeable":"mergeable","threads":0}"#.utf8))
        #expect(good.problemTexts.isEmpty)
        #expect(!good.needsReview)
        #expect(good.checksText == "CI passing")
        #expect(PRStatus(checks: "pending", threads: 1).checksText == "CI running")
        let none = try decoder.decode(PMTask.self, from: Data(#"{"id":2,"title":"x","source":"github","state":"open","focus":false,"pr_status":null}"#.utf8))
        #expect(none.prStatus == nil)
    }

    @Test func taskDecodesWithMissingFields() throws {
        let json = ##"{"id":7,"title":"Fix the thing","source":"clickup","state":"active","focus":true,"client_name":"Globex","client_color":"#019eff","due_date":"2026-12-09","project_repo_path":"/tmp/x","project_repos":["/tmp/x","/tmp/y"]}"##
        let task = try decoder.decode(PMTask.self, from: Data(json.utf8))
        #expect(task.id == 7)
        #expect(task.isActive)
        #expect(task.clientName == "Globex")
        #expect(task.scheduledDay == "2026-12-09")
        #expect(task.plannedFor == nil)
        #expect(task.projectRepos == ["/tmp/x", "/tmp/y"])
        #expect(task.canChangeDueDate)
        #expect(!(try decoder.decode(PMTask.self, from: Data(##"{"id":8,"title":"Bug","source":"github","state":"open","focus":false}"##.utf8))).canChangeDueDate)
    }

    @Test func taskDetailReadsTheTaskAndItsExtras() throws {
        let json = #"{"id":7,"title":"A","source":"github","state":"open","focus":false,"prompt":"Do A","branch":"pm-7-a","subtasks":[{"id":8,"title":"B","source":"github","state":"done","focus":false}]}"#
        let detail = try decoder.decode(TaskDetail.self, from: Data(json.utf8))
        #expect(detail.task.title == "A")
        #expect(detail.prompt == "Do A")
        #expect(detail.subtasks.map(\.id) == [8])
        #expect(detail.subtasks[0].isDone)
    }

    @Test func aPlanByProjectCarriesItsTasks() throws {
        let json = #"""
        {"id":4,"kind":"day","by":"project","start_date":"2026-12-09","end_date":"2026-12-09","status":"proposed","source":"rules",
         "settings":{"work_start":"08:30","work_end":"16:30"},
         "blocks":[{"id":"b1","task_id":7,"title":"Globex - App","tasks":[{"id":7,"title":"Ship it"},{"id":8,"title":"Fix nav"}],"start_local":"2026-12-09T09:00","end_local":"2026-12-09T10:00","minutes":60,"on_calendar":false}],
         "deferred":[],"days":[],"candidates":[{"id":7,"title":"Globex - App","tasks":[{"id":7,"title":"Ship it"}]}],"problems":[]}
        """#
        let plan = try decoder.decode(Plan.self, from: Data(json.utf8))
        #expect(plan.by == "project")
        #expect(plan.blocks[0].title == "Globex - App")
        #expect(plan.blocks[0].tasks?.map(\.title) == ["Ship it", "Fix nav"])
    }

    @Test func aPlanByProjectListsTheProjectsItHasNoBlockFor() throws {
        let json = #"""
        {"id":4,"kind":"day","by":"project","start_date":"2026-12-09","end_date":"2026-12-09","status":"drafting","source":"rules",
         "settings":{"work_start":"08:30","work_end":"16:30"},
         "blocks":[{"id":"b1","task_id":7,"title":"Globex - App","pinned":true,"start_local":"2026-12-09T09:00","end_local":"2026-12-09T10:00","minutes":60,"on_calendar":false}],
         "deferred":[],"days":[],"candidates":[],"problems":[],
         "projects":[{"key":"p3","project_id":3,"client_id":1,"title":"Acme - Site","client":"Acme","project":"Site","client_color":"#ff0000","open":2},{"key":"c5","project_id":null,"client_id":5,"title":"Initech","open":1}]}
        """#
        let plan = try decoder.decode(Plan.self, from: Data(json.utf8))
        #expect(plan.blocks[0].pinned == true)
        #expect(plan.projects?.map(\.key) == ["p3", "c5"])
        #expect(plan.projects?[0].projectId == 3)
        #expect(plan.projects?[1].projectId == nil)
        #expect(plan.projects?[1].clientId == 5)
    }

    @Test func planDecodes() throws {
        let json = #"""
        {"id":3,"kind":"day","start_date":"2026-12-09","end_date":"2026-12-09","status":"proposed","source":"rules","summary":"1 block","note":null,
         "revision":1,"settings":{"work_start":"08:30","work_end":"16:30"},
         "blocks":[{"id":"b1","task_id":7,"title":"Fix","start_local":"2026-12-09T09:00","end_local":"2026-12-09T09:45","minutes":45,"reason":"overdue","on_calendar":false}],
         "deferred":[{"task_id":9,"title":"Later","reason":"no free time"}],
         "days":[{"day":"2026-12-09","events":[{"id":"e1","title":"Standup","start_local":"2026-12-09T10:00","end_local":"2026-12-09T10:15","busy":true,"all_day":false,"calendar":"Work"},{"id":"e2","title":"Focus","start_local":"2026-12-09T08:30","end_local":"2026-12-09T10:00","busy":false,"free":true,"all_day":false}],
                   "lunch":{"start_local":"2026-12-09T12:00","end_local":"2026-12-09T12:30"}}],
         "rules":[{"id":"lunch","text":"30 minutes are kept clear for lunch."}],
         "candidates":[{"id":7,"title":"Fix","client":"Globex","project":null,"why":["overdue"],"estimate":45,"due":"2026-12-08"}],
         "problems":[]}
        """#
        let plan = try decoder.decode(Plan.self, from: Data(json.utf8))
        #expect(plan.blocks.first?.startLocal == "2026-12-09T09:00")
        #expect(plan.days.first?.events.first?.title == "Standup")
        #expect(plan.days.first?.events.last?.free == true)
        #expect(plan.days.first?.lunch?.startLocal == "2026-12-09T12:00")
        #expect(plan.rules?.first?.text == "30 minutes are kept clear for lunch.")
        #expect(!plan.isLocked)
        #expect(plan.deferred.first?.taskId == 9)
    }

    @Test func aPlanWaitingOnTheDeviceModelCarriesItsRequestAndTheAnswerGoesBackAsTheAPIReadsIt() throws {
        let json = #"""
        {"id":3,"kind":"day","start_date":"2026-12-09","end_date":"2026-12-09","status":"drafting","source":"rules","summary":null,"note":null,
         "revision":1,"settings":{"work_start":"08:30","work_end":"16:30"},"blocks":[],"deferred":[],"days":[],"candidates":[],"problems":[],
         "device_request":{"system":"You plan.","prompt":"Now: 2026-12-09T08:00"}}
        """#
        let plan = try decoder.decode(Plan.self, from: Data(json.utf8))
        #expect(plan.isDrafting && plan.deviceRequest?.prompt == "Now: 2026-12-09T08:00")
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let answer = DevicePlanAnswer(summary: "Footer first.", blocks: [DevicePlanBlock(taskId: 7, start: "2026-12-09T09:00", end: "2026-12-09T10:00", reason: "overdue")], deferred: [DevicePlanDeferral(taskId: 9, reason: "no room")])
        let text = String(decoding: try encoder.encode(PlanProposal(output: answer)), as: UTF8.self)
        #expect(text.contains("\"task_id\":7") && text.contains("\"start\":\"2026-12-09T09:00\"") && !text.contains("\"error\""))
        #expect(String(decoding: try encoder.encode(PlanProposal(error: "too big")), as: UTF8.self) == #"{"error":"too big"}"#)
        #expect(String(decoding: try encoder.encode(PlanCreate(kind: "day", date: "2026-12-09", instruction: nil, claude: true, engine: "device")), as: UTF8.self).contains("\"engine\":\"device\""))
    }

    @Test func blockEditEncodesSnakeCase() throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let data = try encoder.encode(PlanPatch(blocks: [BlockEdit(id: "b1", taskId: 7, startLocal: "2026-12-09T09:30", endLocal: "2026-12-09T10:00", reason: nil)]))
        let text = String(decoding: data, as: UTF8.self)
        #expect(text.contains("\"start_local\":\"2026-12-09T09:30\""))
        #expect(text.contains("\"task_id\":7"))
    }

    @Test func destinationsDecodeAndANewTaskEncodesSnakeCase() throws {
        let json = #"{"destinations":[{"source":"clickup","kind":"list","id":"102","name":"Inbox","label":"ClickUp · Web › Inbox"}],"problems":[],"assignees":{"clickup":"rob"}}"#
        let found = try decoder.decode(TaskDestinations.self, from: Data(json.utf8))
        #expect(found.destinations.first?.key == "clickup:list:102" && found.assignees?["clickup"] == "rob")
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = NewTaskBody(project: 3, title: "Fix", body: nil, destination: .init(source: "clickup", kind: "list", id: "102"), assignToMe: true)
        let text = String(decoding: try encoder.encode(body), as: UTF8.self)
        #expect(text.contains("\"assign_to_me\":true") && text.contains("\"project\":3") && !text.contains("\"body\""))
        let team = TaskDestination(source: "linear", kind: "team", id: "ENG", name: "Eng", label: "Linear · Eng (team)")
        #expect(team.place == "Eng" && team.kindLabel == "Team" && team.supportsDueDate)
        #expect(!TaskDestination(source: "github", kind: "repo", id: "acme/a", name: "acme/a", label: "GitHub · acme/a").supportsDueDate)
        let due = String(decoding: try encoder.encode(NewTaskBody(project: 3, title: "Fix", body: nil, dueDate: "2026-12-31", destination: nil, assignToMe: true)), as: UTF8.self)
        #expect(due.contains("\"due_date\":\"2026-12-31\""))
        // The pull request and merge boxes go with the task; left out, the project's settings apply.
        #expect(!text.contains("open_pr") && !text.contains("auto_merge"))
        let chosen = String(decoding: try encoder.encode(NewTaskBody(project: 3, title: "Fix", body: nil, destination: nil, assignToMe: true, openPr: false, autoMerge: true)), as: UTF8.self)
        #expect(chosen.contains("\"open_pr\":false") && chosen.contains("\"auto_merge\":true"))
        // They start as the project's: its own pull request choice, else its client's; merging is off unless the project turned it on.
        #expect(Project(id: 1, slug: "a", name: "A", autoPr: nil, clientAutoPr: true).opensPullRequests)
        #expect(!Project(id: 1, slug: "a", name: "A", autoPr: false, clientAutoPr: true).opensPullRequests)
        #expect(!Project(id: 1, slug: "a", name: "A").opensPullRequests)
        #expect(Project(id: 1, slug: "a", name: "A", githubRepo: "acme/a").canCreateTasks)
        #expect(!Project(id: 2, slug: "b", name: "B").canCreateTasks)
    }

    @Test func onboardingDecodesTeamsAndEncodesSnakeCase() throws {
        let json = #"{"locations":[{"kind":"team","id":"WEB","name":"Web","account_id":4,"account":"rob"},{"kind":"project","id":"abc123","name":"Site","account_id":null,"account":"rob"}],"problems":[]}"#
        let found = try decoder.decode(LinearLocations.self, from: Data(json.utf8))
        #expect(found.locations.first?.key == "4:WEB")
        #expect(found.locations.filter { $0.kind == "team" }.count == 1)
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = OnboardingBody(name: "Acme", management: "internal", projectName: "Website", linearTeam: "WEB", linearAccount: 4)
        let text = String(decoding: try encoder.encode(body), as: UTF8.self)
        #expect(text.contains("\"project_name\":\"Website\"") && text.contains("\"linear_team\":\"WEB\"") && text.contains("\"linear_account\":4"))
        let project = String(decoding: try encoder.encode(OnboardingBody(kind: "project", client: "acme", projectName: "Portal", linearTeam: "WEB", linearAccount: 4)), as: UTF8.self)
        #expect(project.contains("\"kind\":\"project\"") && project.contains("\"client\":\"acme\"") && !project.contains("management"))
        let made = try decoder.decode(Onboarded.self, from: Data(#"{"client":{"id":1,"slug":"acme","name":"Acme"},"project":null,"linear":null,"message":"Added Acme"}"#.utf8))
        #expect(made.client.slug == "acme" && made.project == nil && made.message == "Added Acme")
    }

    @Test func aNewGithubRepositoryIsPrivateAndNamedLikeTheProject() throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = OnboardingBody(kind: "project", client: "acme", projectName: "Portal", linearTeam: "WEB", newGithubRepo: NewGithubRepo(name: "portal", owner: "acme", private: true, account: 4))
        let text = String(decoding: try encoder.encode(body), as: UTF8.self)
        #expect(text.contains("\"new_github_repo\":{") && text.contains("\"private\":true") && text.contains("\"owner\":\"acme\"") && text.contains("\"account\":4"))
        #expect(!String(decoding: try encoder.encode(OnboardingBody(name: "Acme", management: "external")), as: UTF8.self).contains("new_github_repo"))
        let found = try decoder.decode(GithubOwners.self, from: Data(#"{"owners":[{"login":"octo","kind":"user","avatar_url":"https://a/o","account_id":4,"account":"octo"},{"login":"acme","kind":"org","avatar_url":null,"account_id":null,"account":"GITHUB_TOKEN"}],"problems":[]}"#.utf8))
        #expect(found.owners.map(\.key) == ["4:octo", ":acme"])
        #expect(found.owners[0].avatarUrl == "https://a/o")

        #expect(NewRepoDraft.name(from: "Website  Redesign!") == "website-redesign")
        #expect(NewRepoDraft.name(from: "Café Ñandú") == "cafe-nandu")
        #expect(NewRepoDraft.isValid("website-redesign") && NewRepoDraft.isValid("a.b_c-1"))
        #expect(!NewRepoDraft.isValid("two words") && !NewRepoDraft.isValid("..") && !NewRepoDraft.isValid("site.git") && !NewRepoDraft.isValid(""))
        let draft = NewRepoDraft()
        draft.owners = found.owners
        draft.owner = found.owners[1].key
        #expect(draft.request(for: "Portal") == NewGithubRepo(name: "portal", owner: "acme", private: true, account: nil))
        draft.typedName = "portal-site"
        draft.isPrivate = false
        #expect(draft.request(for: "Portal") == NewGithubRepo(name: "portal-site", owner: "acme", private: false, account: nil))
        draft.typedName = "no good"
        #expect(draft.request(for: "Portal") == nil)
    }

    @Test func theLinearOverviewDecodesWhatPmFollowsAndWhatItDoesNot() throws {
        let json = #"""
        {"connected":true,"problems":[],
         "projects":[
          {"id":"u1","slug_id":"aaa111","name":"Website","url":"https://linear.app/x/project/website-aaa111","status":"In Progress","status_type":"started","account_id":4,"account":"rob","workspace":"Sefer",
           "teams":[{"key":"WEB","name":"Web"}],"initiatives":[{"id":"i1","name":"Acme 2026"}],
           "pm_projects":[{"id":9,"slug":"site","name":"Site","status":"active","client_slug":"acme","client_name":"Acme"}],"via_team":[],"suggested_client":null},
          {"id":"u2","slug_id":"bbb222","name":"Mobile","url":null,"status":"Completed","status_type":"completed","account_id":null,"account":null,
           "teams":[],"initiatives":[],"pm_projects":[],"via_team":[{"id":10,"slug":"web-team","name":"Web team","client_slug":"acme","client_name":"Acme"}],
           "suggested_client":{"id":3,"slug":"acme","name":"Acme","color":null}}],
         "initiatives":[{"id":"i1","name":"Acme 2026","url":"u","status":"Active","project_count":2,"account_id":4,"account":"rob","client":{"id":3,"slug":"acme","name":"Acme","color":"#019eff"}},
                        {"id":"i2","name":"Globex","url":null,"status":"Planned","project_count":0,"account_id":null,"account":null,"client":null}]}
        """#
        let found = try decoder.decode(LinearOverview.self, from: Data(json.utf8))
        #expect(found.connected)
        let (website, mobile) = (found.projects[0], found.projects[1])
        #expect(website.pmProjects.map(\.ref) == ["acme/site"] && !website.finished)
        #expect(mobile.pmProjects.isEmpty && mobile.finished && mobile.viaTeam.map(\.name) == ["Web team"])
        #expect(mobile.suggestedClient?.id == 3)
        #expect(found.initiatives.map { $0.client?.slug } == ["acme", nil])
        #expect(found.limits == nil)
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = LinearClientBody(name: "Globex", linearInitiative: .init(id: "i2", name: "Globex", url: nil))
        let text = String(decoding: try encoder.encode(body), as: UTF8.self)
        #expect(text.contains("\"linear_initiative\":{") && text.contains("\"id\":\"i2\""))
    }

    @Test func aFreeLinearWorkspaceSaysHowFullItsIssueLimitIs() throws {
        let json = #"""
        {"connected":true,"projects":[],"initiatives":[],"problems":[],
         "limits":[
          {"id":"o1","workspace":"Sefer","account_id":4,"account":"rob","url_key":"sefer","plan":"free","seats":null,"trial_ends_at":null,"users":1,
           "issue_count":202,"issue_limit":250,"issues_created":251,
           "quotas":[{"key":"max-teams","name":"Teams","description":"Maximum number of active teams in the workspace.","limit":1000,"scope":"workspace"}],"note":null},
          {"id":"o2","workspace":"Globex","plan":"business","issue_count":600,"issue_limit":null,"issues_created":900,"quotas":[],"note":"quotas: not allowed"}]}
        """#
        let found = try decoder.decode(LinearOverview.self, from: Data(json.utf8))
        let (free, paid) = (try #require(found.limits?[0]), try #require(found.limits?[1]))
        #expect(free.planName == "Free" && free.left == 48 && free.level == .ok)
        #expect(free.quotas.first?.scopeLabel == "whole workspace")
        #expect(paid.issueLimit == nil && paid.fraction == nil && paid.level == .ok && paid.planName == "Business")
        var full = free
        full.issueCount = 225
        #expect(full.level == .near)
        full.issueCount = 251
        #expect(full.level == .full && full.left == 0 && full.fraction == 1)
    }

    /// Reads the running stack's real answers, so a change to the API shows up here. `PM_LIVE_API=1 make test`.
    @Test func liveAPIDecodes() async throws {
        guard ProcessInfo.processInfo.environment["PM_LIVE_API"] == "1" else { return }
        let client = try #require(APIClient(connection: Connection(url: Connection.defaultURL, token: Connection.defaultToken)))
        let overview: Overview = try await client.get("/overview")
        #expect(overview.counts.open >= 0)
        let tasks: [PMTask] = try await client.get("/tasks", query: ["limit": "200"])
        #expect(!tasks.isEmpty)
        let _: [Project] = try await client.get("/projects")
        let _: [Client] = try await client.get("/clients")
        let _: [SyncRun] = try await client.get("/sync")
        let _: Accounts = try await client.get("/accounts")
        let _: SearchResults = try await client.get("/search", query: ["q": "the"])
        let detail: TaskDetail = try await client.get("/tasks/\(tasks[0].id)")
        #expect(detail.task.id == tasks[0].id)
        let project: ProjectDetail = try await client.get("/projects/\(tasks.compactMap(\.projectId).first ?? 1)")
        #expect(!project.project.name.isEmpty)
        // A project page opens by client and project name, the way the screens ask for it.
        let listed: [Project] = try await client.get("/projects")
        if let first = listed.first(where: { $0.clientSlug != nil }) {
            let byName: ProjectDetail = try await client.get("/projects/\(APIClient.segment("\(first.clientSlug ?? "")/\(first.slug)"))")
            #expect(byName.project.id == first.id)
        }
        let listing: [PlanListing] = try await client.get("/plans", query: ["date": Day.today(), "kind": "day"])
        for item in listing { let _: Plan = try await client.get("/plans/\(item.id)") }
        let _: CalendarList = try await client.get("/calendars")
    }
}

extension ModelTests {
    @Test func changingATaskSendsOnlyWhatChangesAndNullToClear() throws {
        let body = AppSession.changeBody(body: .some("## Steps"), project: 4)
        #expect(Set(body.keys) == ["body", "project"])
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(AppSession.changeBody(dueDate: .some(nil), body: .some(nil)))) as? [String: Any]
        #expect(json?["body"] is NSNull)
        #expect(json?["due_date"] is NSNull)
        let moved = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any]
        #expect(moved?["project"] as? Int == 4)
        #expect(moved?["body"] as? String == "## Steps")
        #expect(AppSession.changeBody().isEmpty)
    }

    @Test func aBitbucketPullRequestAndIssueDecode() throws {
        let pull = try decoder.decode(PMTask.self, from: Data(#"{"id":8,"title":"Fix login","source":"bitbucket","kind":"pr","state":"active","focus":false,"external_id":"acme/site!4","url":"https://bitbucket.org/acme/site/pull-requests/4"}"#.utf8))
        #expect(pull.sourceName == "Bitbucket" && pull.sourceIcon == "git-branch")
        #expect(!pull.canChangeStatus && !pull.canDelete)
        let project = try decoder.decode(Project.self, from: Data(#"{"id":2,"slug":"site","name":"Site","bitbucket_repos":["acme/site"],"bitbucket_account_id":3}"#.utf8))
        #expect(project.bitbucketRepos == ["acme/site"] && project.bitbucketAccountId == 3)
    }

    @Test func aTaskSaysWhetherItsDescriptionCanBeEditedAndItCanBeMoved() throws {
        func task(_ source: String, _ kind: String) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"x","source":"\#(source)","kind":"\#(kind)","state":"open","focus":false,"message":"Moved ENG-5 to Site"}"#.utf8))
        }
        #expect(try task("linear", "issue").canEditBody && task("linear", "issue").canMoveProject)
        #expect(try task("github", "issue").canEditBody && !task("github", "issue").canMoveProject)
        #expect(try !task("jira", "issue").canEditBody)
        #expect(try task("github", "pr").canComment && task("clickup", "issue").canComment && task("linear", "issue").canComment && !task("jira", "issue").canComment && !task("bitbucket", "pr").canComment)
        #expect(try !task("linear", "pr").canMoveProject)
        #expect(try task("linear", "issue").message == "Moved ENG-5 to Site")
        let project = try decoder.decode(Project.self, from: Data(#"{"id":2,"slug":"site","name":"Site","linear_targets":[{"kind":"team","id":"WEB"}]}"#.utf8))
        #expect(project.followsLinear)
        #expect(try !decoder.decode(Project.self, from: Data(#"{"id":3,"slug":"a","name":"A"}"#.utf8)).followsLinear)
    }

    @Test func subtasksAreMadeUnderAParentAndTasksMovedUnderOne() throws {
        func task(_ source: String, _ kind: String, project: String = "\"project_id\":2,") throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"x","source":"\#(source)","kind":"\#(kind)",\#(project)"state":"open","focus":false}"#.utf8))
        }
        #expect(try task("github", "issue").canHaveSubtasks && task("clickup", "task").canHaveSubtasks && task("linear", "issue").canHaveSubtasks)
        #expect(try !task("jira", "issue").canHaveSubtasks && !task("linear", "pr").canHaveSubtasks && !task("linear", "issue", project: "").canHaveSubtasks)
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(AppSession.changeBody(parent: 9))) as? [String: Any]
        #expect(json?["parent_id"] as? Int == 9 && json?.count == 1)
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let made = String(decoding: try encoder.encode(NewTaskBody(project: nil, title: "Wire it", body: nil, destination: nil, assignToMe: true, parentId: 4)), as: UTF8.self)
        #expect(made.contains("\"parent_id\":4") && !made.contains("\"project\"") && !made.contains("\"destination\""))
    }

    @Test func onlyAnOpenTaskAtASourceThatTakesCommentsCanBeResearched() throws {
        func task(_ source: String, _ kind: String, state: String = "open") throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"x","source":"\#(source)","kind":"\#(kind)","state":"\#(state)","focus":false}"#.utf8))
        }
        #expect(try task("github", "issue").canResearch && task("clickup", "task").canResearch && task("linear", "issue", state: "active").canResearch)
        #expect(try !task("jira", "issue").canResearch && !task("linear", "pr").canResearch && !task("linear", "issue", state: "done").canResearch)
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(LaunchBody(taskId: 7, projectId: nil, action: "research", newThread: false, followup: nil, repo: nil))) as? [String: Any]
        #expect(json?["action"] as? String == "research" && json?["taskId"] as? Int == 7)
    }

    @Test func theButtonOffersTheTypeOfAgentLastUsedWhereItCanBeUsed() {
        #expect(AgentType.suggested(last: "research", canCode: true, canResearch: true) == .research)
        #expect(AgentType.suggested(last: "coding", canCode: true, canResearch: true) == .coding)
        // Nothing started yet: coding where there is a folder, research where there is none.
        #expect(AgentType.suggested(last: nil, canCode: true, canResearch: true) == .coding)
        #expect(AgentType.suggested(last: nil, canCode: false, canResearch: true) == .research)
        // What was last used but cannot be used here gives way.
        #expect(AgentType.suggested(last: "coding", canCode: false, canResearch: true) == .research)
        #expect(AgentType.suggested(last: "research", canCode: true, canResearch: false) == .coding)
        #expect(AgentType.suggested(last: nil, canCode: false, canResearch: false) == nil)
    }

    @Test func designIsOfferedWhereADesignToolIsConnectedAndFirstOnlyOnceUsed() throws {
        func task(_ extra: String) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"x","source":"github","kind":"issue","state":"open","focus":false\#(extra)}"#.utf8))
        }
        #expect(try !task("").canDesign && !task(#","design_tools":[]"#).canDesign)
        let connected = try task(#","design_tools":[{"id":"a1","kind":"doop","name":"Doop"}]"#)
        #expect(connected.canDesign && connected.designTools?.first?.name == "Doop")
        #expect(AgentType.suggested(last: "design", canCode: true, canResearch: true, canDesign: true) == .design)
        #expect(AgentType.suggested(last: "design", canCode: true, canResearch: true, canDesign: false) == .coding)
        #expect(AgentType.suggested(last: nil, canCode: false, canResearch: true, canDesign: true) == .research)
        let settings = try decoder.decode(DesignSettings.self, from: Data(#"{"design_tools":[{"id":"a1","kind":"figma","name":"Figma","server":"claude.ai Figma","url":null,"notes":null}]}"#.utf8))
        #expect(settings.designTools?.first?.server == "claude.ai Figma")
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let sent = String(decoding: try encoder.encode(DesignToolsBody(designTools: [DesignTool(id: nil, kind: "doop", name: "Doop", server: "doop")])), as: UTF8.self)
        #expect(sent.contains("\"design_tools\"") && !sent.contains("\"id\""))
    }

    @Test func aTaskSaysWhenItLastChangedAndWhenItWasStarted() throws {
        func task(_ extra: String) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(#"{"id":1,"title":"x","source":"linear","state":"open","focus":false\#(extra)}"#.utf8))
        }
        #expect(try task("").historyText == nil)
        let changed = try task(#","source_updated_at":"2020-01-02T03:04:05.000Z""#)
        #expect(changed.lastUpdated != nil)
        #expect(changed.historyText?.hasPrefix("Updated ") == true && changed.historyText?.contains("Started") == false)
        #expect(try task(#","start_date":"2020-01-02""#).historyText == "Started Jan 2")
        // A start date still to come is not a start.
        #expect(try task(#","start_date":"2999-01-02""#).historyText == nil)
        #expect(try task(#","updated_at":"2020-01-02T03:04:05.000Z","start_date":"2020-01-01""#).historyText?.hasSuffix(" · Started Jan 1") == true)
    }

    @Test func aServerThatIgnoredADescriptionOrAMoveIsNoticed() throws {
        func answer(_ json: String) throws -> PMTask {
            try decoder.decode(PMTask.self, from: Data(("{\"id\":1,\"title\":\"x\",\"source\":\"linear\",\"state\":\"open\",\"focus\":false," + json + "}").utf8))
        }
        // It kept what was sent (line feeds, nothing for blank text).
        #expect(try AppSession.notKept(body: .some("- [x] a\r\n- [ ] b"), project: nil, answer: answer(#""body":"- [x] a\n- [ ] b""#)) == nil)
        #expect(try AppSession.notKept(body: .some("  "), project: nil, answer: answer(#""body":null"#)) == nil)
        #expect(try AppSession.notKept(body: .some(nil), project: nil, answer: answer(#""body":null"#)) == nil)
        // An old server answers with the old text, or the old project.
        #expect(try AppSession.notKept(body: .some("- [x] a"), project: nil, answer: answer(#""body":"- [ ] a""#)) != nil)
        #expect(try AppSession.notKept(body: .some("new"), project: nil, answer: answer(#""body":null"#)) != nil)
        #expect(try AppSession.notKept(body: nil, project: 4, answer: answer(#""project_id":2"#)) != nil)
        #expect(try AppSession.notKept(body: nil, project: 4, answer: answer(#""project_id":4"#)) == nil)
        #expect(try AppSession.notKept(body: nil, project: nil, answer: answer("\"body\":\"old\"")) == nil)
        // A title the server did not keep is noticed too.
        #expect(try AppSession.notKept(title: "x", body: nil, project: nil, answer: answer(#""body":null"#)) == nil)
        #expect(try AppSession.notKept(title: "New", body: nil, project: nil, answer: answer(#""body":null"#)) != nil)
        #expect(AppSession.changeBody(title: "New").keys.contains("title"))
        #expect(!AppSession.changeBody().keys.contains("title"))
    }
}

/// What the chips in a note read from a running pm API (`PM_CHIPS_API=http://127.0.0.1:4301 PM_CHIPS_TOKEN=… make test`): the web
/// address, then the task, client, project and issue a note links to.
@Suite struct ChipLoadingTests {
    @MainActor @Test func aRunningServerGivesWhatChipsShow() async throws {
        let environment = ProcessInfo.processInfo.environment
        guard let url = environment["PM_CHIPS_API"], let token = environment["PM_CHIPS_TOKEN"] else { return }
        let loader = TaskChipLoader(session: AppSession(connection: Connection(url: url, token: token)))
        await loader.loadWebURL()
        let web = try #require(loader.webURLs)
        #expect(web == [environment["PM_CHIPS_WEB"] ?? "https://pm.example.com"])
        let text = "\(web[0])/tasks/1 \(web[0])/clients/acme \(web[0])/projects/1 https://github.com/acme/site/issues/7"
        let targets = try #require(TaskLink.onlyTasks(in: text, webURLs: web))
        #expect(targets.count == 4)
        await loader.load(targets)
        #expect(loader.missing.isEmpty, "\(loader.missing)")
        #expect(loader.tasks[.task(1)]?.title == "Move DNS")
        #expect(loader.tasks[.client("acme")]?.title == "Acme Co")
        #expect(loader.tasks[.project(1)]?.route == "acme/site")
        #expect(loader.tasks[.source("https://github.com/acme/site/issues/7")]?.source == "github")
    }
}
