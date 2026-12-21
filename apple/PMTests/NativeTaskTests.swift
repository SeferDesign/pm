import Foundation
import Testing
@testable import PM

struct NativeTaskTests {
    private func task(_ source: String, kind: String? = nil) -> PMTask {
        PMTask(id: 1, title: "Write copy", source: source, kind: kind, externalId: "APP-1", state: "open", focus: false)
    }

    @Test func aTaskMadeInPmCanBeChangedMovedCommentedOnAndDeletedInPm() {
        let native = task("pm")
        #expect(native.canChangeDueDate && native.canChangePriority && native.canEditBody && native.canComment)
        #expect(native.canEditTitle && native.canMoveProject && native.canDelete && native.canEditDetails)
        #expect(native.sourceName == "pm")
        #expect(native.deleteWarning == "Delete APP-1 \u{201C}Write copy\u{201D}? Its comments go with it, and that cannot be undone.")
    }

    @Test func labelsAssigneesAndBlockersBelongToTasksInPmNotToPullRequestsOrOtherSources() {
        #expect(!task("linear").canEditDetails)
        #expect(!task("pm", kind: "pr").canEditDetails)
    }

    @Test func labelsTypedInABoxBecomeAListWithoutBlanksOrRepeats() {
        #expect(labelsFrom(" design, Urgent ,, design,URGENT ") == ["design", "Urgent"])
        #expect(labelsFrom("").isEmpty)
    }

    @Test func theTaskKeyIsSentUppercaseAndBlankMeansNone() throws {
        var draft = ProjectDraft(clientId: 7)
        draft.name = "Site"
        draft.taskKey = "app"
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft.body(creating: true))) as? [String: Any]
        #expect(body?["task_key"] as? String == "APP")
        draft.taskKey = "  "
        let blank = try JSONSerialization.jsonObject(with: JSONEncoder().encode(draft.body(creating: true))) as? [String: Any]
        #expect(blank?["task_key"] is NSNull)
    }

    @Test func aCommentEditedInPmSaysSo() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let comment = try decoder.decode(TaskComment.self, from: Data(#"{"id":"4","author":"Dana","body":"Hi","edited":true}"#.utf8))
        #expect(comment.edited == true)
    }

    @Test func theDryRunAndTheConversionDecodeAsTheServerSendsThem() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let plan = try decoder.decode(ConversionPlan.self, from: Data(#"{"project":{"id":3},"tasks":{"total":3,"open":2,"done":1,"with_comments":1,"with_pictures":0},"teams":[{"key":"ENG","highest":57,"linear":57,"held":12}],"task_key":{"current":null,"next":"ENG"},"relinked":{"subtasks":1,"pull_requests":2},"problems":[],"ready":true}"#.utf8))
        #expect(plan.ready && plan.tasks.withComments == 1 && plan.relinked.pullRequests == 2)
        #expect(plan.nextNumber == 58)
        let conversion = try decoder.decode(Conversion.self, from: Data(#"{"id":1,"status":"converted","tasks":3,"content":{"done":2,"problems":1,"pending":0},"linear":{"moved":2,"skipped":1,"failed":0,"pending":0}}"#.utf8))
        #expect(conversion.converted && conversion.hasLoose)
        let step = try decoder.decode(ConversionStep.self, from: Data(#"{"done":3,"remaining":0,"last":12,"failed":[{"id":12,"external_id":"ENG-12","problems":["comments: busy"]}],"conversion":{"id":1,"status":"converted","tasks":3,"content":{"done":2,"problems":1,"pending":0},"linear":{"moved":0,"skipped":0,"failed":0,"pending":3}}}"#.utf8))
        #expect(step.failed.first?.externalId == "ENG-12" && step.conversion.linear.pending == 3)
        // A move made without the Linear step leaves it for the person to ask for: a retry never starts it.
        #expect(!step.conversion.linearStarted && step.conversion.linearLeft && step.conversion.hasLoose)
        #expect(conversion.linearStarted && !conversion.linearLeft)
    }
}
