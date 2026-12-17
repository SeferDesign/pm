import Foundation

extension AppSession {
    /// Changes the ticked tasks together (one request, `POST /tasks/batch`) and says how it went, with Undo for what only pm keeps. The tasks
    /// the action does not apply to are left out. `fields` carry what the action needs (a day, a project, who a task waits on). When every
    /// task changed, select mode ends; the ones that were refused stay ticked for another try.
    func runBulk(_ action: BulkAction, _ tasks: [PMTask], fields: [String: JSONValue] = [:], focus: Bool = true, clearsPlan: Bool = false) async {
        let targets = BulkRules.eligible(action, tasks)
        guard !targets.isEmpty else {
            show(.failure, "None of the selected tasks can be changed that way")
            return
        }
        bulk.busy = true
        defer { bulk.busy = false }
        var body = fields
        body["ids"] = .array(targets.map { .int($0.id) })
        body["action"] = .string(action.rawValue)
        do {
            let answer: BulkAnswer = try await client().send("POST", "/tasks/batch", body: body)
            didChangeData()
            let changed = Set(answer.results.filter(\.ok).map(\.id))
            let back = changed.isEmpty ? nil : BulkRules.undo(action, targets.filter { changed.contains($0.id) })
            let said = BulkRules.summary(action, answer: answer, tasks: targets, focus: focus, clearsPlan: clearsPlan)
            let undo = back.map { batches in BannerAction(label: "Undo") { Task { await self.undoBulk(batches) } } }
            show(said.ok ? .success : .failure, said.text, action: undo)
            let refused = answer.results.filter { !$0.ok }.map(\.id)
            if refused.isEmpty { bulk.stop() } else { bulk.keep(refused) }
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// Puts tasks back as they were, group by group.
    func undoBulk(_ batches: [[String: JSONValue]]) async {
        do {
            for body in batches { let _: BulkAnswer = try await client().send("POST", "/tasks/batch", body: body) }
            didChangeData()
            show(.success, "Put back")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}
