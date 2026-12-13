import SwiftUI

/// The apps an agent can start in, as the API lists them (`agent_apps`). T3 Code is the default, and the only one pm follows afterwards.
enum AgentApp {
    static let all: [(id: String, name: String, symbol: String)] = [
        ("t3", "T3 Code", "bot"),
        ("claude", "Claude Code", "sparkles"),
        ("codex", "Codex", "square-terminal")
    ]

    static func name(_ id: String) -> String { all.first { $0.id == id }?.name ?? id }

    /// The apps as menu rows, with an optional first row that follows another setting.
    static func options(first: RichMenuPicker<String>.Option? = nil) -> [RichMenuPicker<String>.Option] {
        (first.map { [$0] } ?? []) + all.map { .init($0.id, $0.name, mark: .symbol($0.symbol)) }
    }
}

nonisolated struct AgentAppSetting: Codable, Sendable {
    var agentApp: String
}

/// Which app Start Agent uses unless a project says otherwise. Shared with the web app and `pm settings --agent-app`.
struct AgentAppSection: View {
    @Environment(AppSession.self) private var session
    @State private var app = "t3"

    var body: some View {
        SettingsSection("Agents") {
            LabeledContent("Start agents in") {
                RichMenuPicker(selection: Binding(get: { app }, set: { value in Task { await choose(value) } }), options: AgentApp.options())
            }
            Text("Where Start Agent runs, unless a project has its own app. Claude Code and Codex start in a Rex tab, in a new worktree, and pm does not follow them afterwards the way it follows T3 Code.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .task { await load() }
    }

    private func load() async {
        if let setting: AgentAppSetting = try? await session.get("/settings") { app = setting.agentApp }
    }

    private func choose(_ value: String) async {
        let before = app
        app = value
        do {
            let saved: AgentAppSetting = try await session.client().send("PATCH", "/settings", body: AgentAppSetting(agentApp: value))
            app = saved.agentApp
        } catch {
            app = before
            session.show(.failure, error.localizedDescription)
        }
    }
}

nonisolated struct NotesAppSetting: Codable, Sendable {
    var notesApp: String
}

/// How many days without activity make an open task stale (`GET` and `PATCH /settings`).
nonisolated struct StaleSetting: Codable, Sendable {
    var staleDays: Int
}

/// What `GET /settings` says about the app notes files open in.
nonisolated struct NotesAppChoices: Decodable, Sendable {
    var notesApp: String
    var notesApps: [String]
}
