import Foundation
import Testing
@testable import PM

/// Decodes the API's real answers, saved in `contracts/` at the repository root (made by `npm run contracts:update`, which the API's
/// own tests check against the server). When the API changes what it says, those files change, and a model that no longer fits fails here.
struct ContractTests {
    private static let folder = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("contracts")

    private func contract<T: Decodable>(_ name: String, as type: T.Type = T.self) throws -> T {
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

    @Test func tasksDecodeInTheListAndAsOne() throws {
        let tasks: [PMTask] = try contract("tasks")
        #expect(Set(tasks.map(\.title)) == ["Move DNS", "Hero image"])
        let move = try #require(tasks.first { $0.externalId == "acme/site#7" })
        #expect(move.dueDate == "2026-12-20" && move.source == "github" && move.focus)
        let detail: TaskDetail = try contract("task")
        #expect(detail.task.id == move.id)
        #expect(detail.task.body == "Point the records at the new host.")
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

    @Test func changesSearchSyncAccountsAndThePulseDecode() throws {
        let changes: Changes = try contract("changes")
        #expect(!changes.events.isEmpty)
        let found: SearchResults = try contract("search")
        #expect(found.tasks.map(\.title) == ["Move DNS"])
        let runs: [SyncRun] = try contract("sync")
        #expect(runs.map(\.source) == ["markdown"])
        let accounts: Accounts = try contract("accounts")
        #expect(accounts.accounts.map(\.login) == ["octo"])
        let pulse: Pulse = try contract("pulse")
        #expect(!pulse.version.isEmpty)
    }
}
