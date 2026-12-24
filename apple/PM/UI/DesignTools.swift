import SwiftUI
import SeferUI
import SeferBrand

/// What the API says about a design tool on a task (`design_tools` on `GET /tasks/:id`): enough to know Design can be offered.
nonisolated struct DesignToolRef: Codable, Sendable, Hashable {
    var id: String
    var kind: String
    var name: String
}

/// A design tool connected in Settings (`design_tools` in `GET` and `PATCH /settings`, shared with the web app): Doop, Figma or any other design
/// app with an MCP server. `server` is the MCP server's name in Claude Code; `url` is where an instance lives (a local Doop's address).
nonisolated struct DesignTool: Codable, Sendable, Hashable, Identifiable {
    var id: String?
    var kind: String
    var name: String
    var server: String
    var url: String?
    var notes: String?

    /// Each kind has a Lucide icon (there is no logo for them as there is for sources): the same ones the web app draws.
    static let kinds: [(id: String, name: String, icon: String, server: String)] = [
        ("doop", "Doop", "frame", "doop"), ("figma", "Figma", "pen-tool", "claude.ai Figma"), ("other", "Another tool", "palette", "")
    ]
    static func icon(_ kind: String) -> String { kinds.first { $0.id == kind }?.icon ?? "palette" }
    static func kindName(_ kind: String) -> String { kinds.first { $0.id == kind }?.name ?? kind }
    static func defaultServer(_ kind: String) -> String { kinds.first { $0.id == kind }?.server ?? "" }
}

/// `GET /settings`, for the part about design tools.
nonisolated struct DesignSettings: Codable, Sendable {
    var designTools: [DesignTool]?
}

nonisolated struct DesignToolsBody: Encodable, Sendable {
    var designTools: [DesignTool]
}

/// The design tools the Design agent works in, in Settings → Apps and Agents: each with edit and disconnect buttons, and one to connect another.
/// The whole list is saved each time it changes.
struct DesignToolsField: View {
    @Environment(AppSession.self) private var session
    /// Nil until read: the list is saved whole, so nothing is changed before it is known.
    @State private var loaded: [DesignTool]?
    @State private var failed = false
    @State private var editing: DesignTool?

    private var tools: [DesignTool] { loaded ?? [] }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            LabeledContent("Design tools") {
                Button { editing = DesignTool(id: nil, kind: "doop", name: "", server: "") } label: { Label("Connect a design tool", icon: "plus") }
                    .buttonStyle(.quiet).labelStyle(.titleAndIcon)
                    .disabled(loaded == nil)
            }
            if failed {
                HStack(spacing: 8) {
                    Text("Couldn’t load your design tools.").font(Theme.small).foregroundStyle(Theme.secondary)
                    Button { Task { await load() } } label: { Label("Retry", icon: "refresh-cw") }.buttonStyle(.quiet)
                }
            } else if loaded != nil, tools.isEmpty {
                Text("Add a design app to offer Design on tasks.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            ForEach(tools) { tool in
                HStack(spacing: 8) {
                    Lucide(DesignTool.icon(tool.kind)).foregroundStyle(Theme.secondary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(tool.name).font(Theme.body.weight(.medium)).lineLimit(1)
                        Text(tool.server + (tool.url.map { " · \($0)" } ?? "")).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.middle)
                    }
                    Spacer(minLength: 8)
                    Button { editing = tool } label: { Lucide("pencil") }.buttonStyle(.quiet).accessibilityLabel("Edit \(tool.name)").help("Edit")
                    Button { Task { await save(tools.filter { $0.id != tool.id }, "\(tool.name) is disconnected") } } label: { Lucide("trash-2") }
                        .buttonStyle(.quiet).accessibilityLabel("Disconnect \(tool.name)").help("Disconnect")
                }
                .padding(.vertical, 4)
            }
            Text("Design uses these through Claude Code’s MCP servers. It can’t touch your files or run commands.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .task { await load() }
        .sheet(item: $editing) { tool in
            DesignToolForm(tool: tool) { saved in
                let next = tool.id == nil ? tools + [saved] : tools.map { $0.id == tool.id ? saved : $0 }
                return await save(next, "\(saved.name) is connected")
            }
        }
    }

    private func load() async {
        failed = false
        do {
            let setting: DesignSettings = try await session.get("/settings")
            loaded = setting.designTools ?? []
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }

    /// Saves the whole list; whether it went through.
    @discardableResult private func save(_ next: [DesignTool], _ message: String) async -> Bool {
        do {
            let saved: DesignSettings = try await session.client().send("PATCH", "/settings", body: DesignToolsBody(designTools: next))
            loaded = saved.designTools ?? next
            session.show(.success, message)
            return true
        } catch {
            session.show(.failure, error.localizedDescription)
            return false
        }
    }
}

/// One design tool: its kind, name, MCP server in Claude Code, where it lives, and notes for the agent.
struct DesignToolForm: View {
    @Environment(\.dismiss) private var dismiss
    @State private var draft: DesignTool
    @State private var url: String
    @State private var notes: String
    @State private var busy = false
    var save: (DesignTool) async -> Bool

    init(tool: DesignTool, save: @escaping (DesignTool) async -> Bool) {
        _draft = State(initialValue: tool)
        _url = State(initialValue: tool.url ?? "")
        _notes = State(initialValue: tool.notes ?? "")
        self.save = save
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(draft.id == nil ? "Connect a design tool" : "Edit design tool").font(Theme.heading)
            Text("Connected through Claude Code’s MCP servers. pm keeps no logins.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            LabeledContent("Tool") {
                RichMenuPicker(selection: $draft.kind, options: DesignTool.kinds.map { .init($0.id, $0.name, mark: .symbol($0.icon)) })
            }
            field("Name", text: $draft.name, prompt: draft.kind == "other" ? "Penpot" : DesignTool.kindName(draft.kind))
            VStack(alignment: .leading, spacing: 4) {
                field("MCP server in Claude Code", text: $draft.server, prompt: DesignTool.defaultServer(draft.kind).isEmpty ? "penpot" : DesignTool.defaultServer(draft.kind))
                Text("The name `claude mcp list` shows for it.").font(Theme.small).foregroundStyle(Theme.tertiary)
            }
            VStack(alignment: .leading, spacing: 4) {
                field("Address (optional)", text: $url, prompt: draft.kind == "doop" ? "http://localhost:3100" : "https://…")
                Text("Your instance’s address, such as a local Doop.").font(Theme.small).foregroundStyle(Theme.tertiary)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text("Notes for the agent (optional)").font(Theme.small).foregroundStyle(Theme.secondary)
                TextField("Notes for the agent", text: $notes, prompt: Text("Our marketing canvas is “Site”; use the Brand file in Figma for colors."), axis: .vertical)
                    .lineLimit(3...6).textFieldStyle(.roundedBorder)
            }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button { submit() } label: { Label(busy ? "Saving…" : "Save", icon: "check") }
                    .buttonStyle(.prominent).keyboardShortcut(.defaultAction).disabled(busy)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 480)
        .presentationDetents([.large])
    }

    private func field(_ title: String, text: Binding<String>, prompt: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Theme.small).foregroundStyle(Theme.secondary)
            TextField(title, text: text, prompt: Text(verbatim: prompt)).textFieldStyle(.roundedBorder).autocorrectionDisabled().textInputAutocapitalizationNever()
        }
    }

    private func submit() {
        busy = true
        var tool = draft
        tool.name = draft.name.trimmingCharacters(in: .whitespaces)
        if tool.name.isEmpty && tool.kind != "other" { tool.name = DesignTool.kindName(tool.kind) }
        tool.server = draft.server.trimmingCharacters(in: .whitespaces)
        if tool.server.isEmpty { tool.server = DesignTool.defaultServer(tool.kind) }
        tool.url = url.trimmingCharacters(in: .whitespaces)
        tool.notes = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            // A failure says why in the banner and keeps the sheet open, so it can be corrected.
            if await save(tool) { dismiss() } else { busy = false }
        }
    }
}
