import Foundation
import Testing
@testable import PM

struct IntentTests {
    private func task(_ id: Int, _ title: String, project: String? = "Site", key: String? = "SDC-1") throws -> PMTask {
        let json = #"{"id":\#(id),"title":"\#(title)","source":"linear","state":"open","focus":false,"external_id":\#(key.map { "\"\($0)\"" } ?? "null"),"project_name":\#(project.map { "\"\($0)\"" } ?? "null")}"#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(PMTask.self, from: Data(json.utf8))
    }

    @Test func whatsNextSaysHowManyAndNamesAtMostFive() throws {
        #expect(WhatsNextIntent.sentence(for: []) == "Nothing is overdue, or planned or due today or tomorrow.")
        #expect(WhatsNextIntent.sentence(for: [try task(1, "Fix DNS")]) == "1 task: Fix DNS.")
        #expect(WhatsNextIntent.sentence(for: [try task(1, "A"), try task(2, "B"), try task(3, "C")]) == "3 tasks: A, B and C.")
        let many = try (1...8).map { try task($0, "T\($0)") }
        #expect(WhatsNextIntent.sentence(for: many) == "8 tasks: T1, T2, T3, T4 and T5, and 3 more.")
    }

    @Test func aTaskEntityShowsItsKeyAndProject() throws {
        let entity = TaskEntity(try task(7, "Move DNS"))
        #expect(entity.id == 7 && entity.title == "Move DNS" && entity.detail == "SDC-1 · Site")
        #expect(TaskEntity(try task(8, "Loose", project: nil, key: nil)).detail == "")
    }
}
