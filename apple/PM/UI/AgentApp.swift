import SwiftUI
import SeferUI
#if os(macOS)
import AppKit
#endif

/// The apps an agent can start in, as the API lists them (`agent_apps`). T3 Code is the default, and the only one pm follows afterwards.
enum AgentApp {
    /// Each app's own logo is in the asset catalog (`AppT3`, `AppClaude`, `AppCodex`). Claude Code uses Claude's mark.
    static let all: [(id: String, name: String, asset: String)] = [
        ("t3", "T3 Code", "AppT3"),
        ("claude", "Claude Code", "AppClaude"),
        ("codex", "Codex", "AppCodex")
    ]

    /// The apps a research agent runs in (`research_apps`): it looks a task up and comments the answer on it. Claude so far.
    static let research: [(id: String, name: String, asset: String)] = [("claude", "Claude", "AppClaude")]

    static func name(_ id: String) -> String { all.first { $0.id == id }?.name ?? id }

    /// The research apps as menu rows, with an optional first row that follows another setting.
    static func researchOptions(first: RichMenuPicker<String>.Option? = nil) -> [RichMenuPicker<String>.Option] {
        (first.map { [$0] } ?? []) + research.map { .init($0.id, $0.name, mark: .app($0.asset)) }
    }

    /// The apps as menu rows, with an optional first row that follows another setting.
    static func options(first: RichMenuPicker<String>.Option? = nil) -> [RichMenuPicker<String>.Option] {
        (first.map { [$0] } ?? []) + all.map { .init($0.id, $0.name, mark: .app($0.asset)) }
    }
}

/// Each type of agent has a default app (`GET` and `PATCH /settings`): coding agents (T3 Code, Claude Code or Codex) and research agents (Claude).
/// A change sends only the one that changed.
nonisolated struct AgentAppSetting: Codable, Sendable {
    var agentApp: String?
    var researchApp: String?
    /// Where pm's own repository is on the Mac, which "Update available" installs from (empty clears it).
    var pmRepo: String?
}

/// The terminal and the editor "Open in terminal" and "Open in editor" use, saved with the person (`GET` and `PATCH /preferences`), so the
/// web app and every device of theirs agree. Rex and Zed until they choose.
nonisolated struct OpenApps: Codable, Sendable {
    var terminalApp = "rex"
    var editorApp = "zed"

    /// Each app's own logo, in the asset catalog: the official SVG for VS Code and Zed, the app icon (PNG) for the rest.
    static let terminals: [(id: String, name: String, asset: String)] = [
        ("rex", "Rex", "AppRex"), ("ghostty", "Ghostty", "AppGhostty"), ("iterm", "iTerm 2", "AppITerm"), ("terminal", "Terminal", "AppTerminal")
    ]
    static let editors: [(id: String, name: String, asset: String)] = [("zed", "Zed", "AppZed"), ("vscode", "VS Code", "AppVSCode")]

    private static let bundles = ["rex": "com.superlogical.rex", "ghostty": "com.mitchellh.ghostty", "iterm": "com.googlecode.iterm2", "terminal": "com.apple.Terminal",
                                  "zed": "dev.zed.Zed", "vscode": "com.microsoft.VSCode"]

    /// Whether the app is on this Mac. An iPhone cannot tell (the Mac is elsewhere), so it says yes.
    @MainActor static func installed(_ id: String) -> Bool {
        #if os(macOS)
        bundles[id].map { NSWorkspace.shared.urlForApplication(withBundleIdentifier: $0) != nil } ?? true
        #else
        true
        #endif
    }

    /// The apps as menu rows: one that is not installed says so, and only the one already chosen stays to be seen.
    @MainActor static func options(_ apps: [(id: String, name: String, asset: String)], chosen: String) -> [RichMenuPicker<String>.Option] {
        apps.filter { installed($0.id) || $0.id == chosen }.map { .init($0.id, $0.name, detail: installed($0.id) ? nil : "Not installed", mark: .app($0.asset)) }
    }
}

/// Which app each type of agent uses unless a project says otherwise: Start Agent (coding) and Research with AI. Shared with the web app.
struct AgentAppSection: View {
    @Environment(AppSession.self) private var session
    @State private var app = "t3"
    @State private var researchApp = "claude"
    @State private var openApps = OpenApps()

    var body: some View {
        SettingsSection("Apps") {
            LabeledContent("Coding agents in") {
                RichMenuPicker(selection: Binding(get: { app }, set: { value in Task { await choose(value) } }), options: AgentApp.options())
            }
            .help("Only T3 Code runs are followed")
            LabeledContent("Research agents in") {
                RichMenuPicker(selection: Binding(get: { researchApp }, set: { value in Task { await choose(research: value) } }), options: AgentApp.researchOptions())
            }
            DesignToolsField()
            LabeledContent("Open terminal in") {
                RichMenuPicker(selection: Binding(get: { openApps.terminalApp }, set: { value in Task { await choose(terminal: value) } }), options: OpenApps.options(OpenApps.terminals, chosen: openApps.terminalApp))
            }
            LabeledContent("Open editor in") {
                RichMenuPicker(selection: Binding(get: { openApps.editorApp }, set: { value in Task { await choose(editor: value) } }), options: OpenApps.options(OpenApps.editors, chosen: openApps.editorApp))
            }
            DisclosureGroup("Advanced") { PMRepoField() }
        }
        .task { await load() }
    }

    private func choose(terminal: String? = nil, editor: String? = nil) async {
        let before = openApps
        if let terminal { openApps.terminalApp = terminal }
        if let editor { openApps.editorApp = editor }
        var body: [String: String] = [:]
        if let terminal { body["terminal_app"] = terminal }
        if let editor { body["editor_app"] = editor }
        do {
            openApps = try await session.client().send("PATCH", "/preferences", body: body)
        } catch {
            openApps = before
            session.show(.failure, error.localizedDescription)
        }
    }

    private func load() async {
        if let setting: AgentAppSetting = try? await session.get("/settings") {
            app = setting.agentApp ?? app
            researchApp = setting.researchApp ?? researchApp
        }
        if let saved: OpenApps = try? await session.get("/preferences") { openApps = saved }
    }

    private func choose(_ value: String) async {
        let before = app
        app = value
        do {
            let saved: AgentAppSetting = try await session.client().send("PATCH", "/settings", body: AgentAppSetting(agentApp: value))
            app = saved.agentApp ?? value
        } catch {
            app = before
            session.show(.failure, error.localizedDescription)
        }
    }

    private func choose(research value: String) async {
        let before = researchApp
        researchApp = value
        do {
            let saved: AgentAppSetting = try await session.client().send("PATCH", "/settings", body: AgentAppSetting(researchApp: value))
            researchApp = saved.researchApp ?? value
        } catch {
            researchApp = before
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// How many days without activity make an open task stale (`GET` and `PATCH /settings`).
nonisolated struct StaleSetting: Codable, Sendable {
    var staleDays: Int
}
