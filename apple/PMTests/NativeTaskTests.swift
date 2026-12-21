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
}
