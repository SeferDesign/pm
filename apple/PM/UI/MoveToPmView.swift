import SwiftUI

// Moving a project's Linear tasks into pm (SDC-288): the web app's Move to pm panel, here as a section of the project's form.

/// GET /projects/:id/convert-linear: what moving would do, and anything that stops it.
nonisolated struct ConversionPlan: Decodable, Sendable {
    struct Counts: Decodable, Sendable { var total: Int; var open: Int; var done: Int; var withComments: Int; var withPictures: Int }
    struct Team: Decodable, Sendable { var key: String; var highest: Int }
    struct TaskKey: Decodable, Sendable { var current: String?; var next: String }
    struct Relinked: Decodable, Sendable { var subtasks: Int; var pullRequests: Int }
    var tasks: Counts
    var teams: [Team]
    var taskKey: TaskKey
    var relinked: Relinked
    var problems: [String]
    var ready: Bool

    /// The number the next task made in the project gets: above the highest Linear used for its key.
    var nextNumber: Int { (teams.first { $0.key == taskKey.next }?.highest ?? 0) + 1 }
}

/// A conversion as the server describes it: how many tasks, and how far the comments and the Linear side have come.
nonisolated struct Conversion: Decodable, Sendable {
    struct Content: Decodable, Sendable { var done: Int; var problems: Int; var pending: Int }
    struct LinearSide: Decodable, Sendable { var moved: Int; var skipped: Int; var failed: Int; var pending: Int }
    struct Restore: Decodable, Sendable { var externalId: String }
    var id: Int
    var status: String
    var tasks: Int
    var createdAt: String?
    var content: Content
    var linear: LinearSide
    var restoreFailed: [Restore]?

    var converted: Bool { status == "converted" }
    /// The Linear step has run before (it moved, skipped or failed an issue). A retry only repeats it then: it changes Linear, so it never runs as a side effect.
    var linearStarted: Bool { linear.moved + linear.failed + linear.skipped > 0 }
    /// Something is left to bring over, or to put right in Linear after it was started.
    var hasLoose: Bool { converted && content.pending + content.problems + linear.failed + (linearStarted ? linear.pending : 0) > 0 }
    /// A move made without the Linear step: its issues wait until the person asks.
    var linearLeft: Bool { converted && !linearStarted && linear.pending > 0 }
}

/// One call of the copy (comments and pictures) or the Linear step: a few tasks done, how many remain, and what failed and why.
nonisolated struct ConversionStep: Decodable, Sendable {
    struct Failure: Decodable, Sendable { var id: Int; var externalId: String; var problems: [String]?; var error: String? }
    var done: Int
    var remaining: Int
    var last: Int
    var failed: [Failure]
    var conversion: Conversion
}

struct MoveToPmSection: View {
    @Environment(AppSession.self) private var session
    var project: Project
    /// Called when a move is made or undone, so the form around it can take up what changed in the project (its Linear places and task key).
    var onChanged: () async -> Void = {}
    @State private var conversion: Conversion?
    @State private var loaded = false
    @State private var reviewing = false
    @State private var busy = false
    @State private var confirmUndo = false
    @State private var confirmLinear = false
    @State private var progress: String?

    private var converted: Bool { conversion?.converted == true }

    var body: some View {
        if loaded && (project.followsLinear || conversion != nil) {
            Section {
                if let conversion, converted {
                    Text("Moved \(conversion.tasks) tasks to pm. This project no longer follows Linear. Comments and pictures: \(conversion.content.done) done\(conversion.content.problems > 0 ? ", \(conversion.content.problems) with something left" : "")\(conversion.content.pending > 0 ? ", \(conversion.content.pending) to go" : ""). Linear: \(conversion.linear.moved) moved to “Moved to pm”\(conversion.linear.failed > 0 ? ", \(conversion.linear.failed) failed" : "")\(conversion.linear.pending > 0 ? ", \(conversion.linear.pending) to go" : "").")
                        .font(Theme.small).foregroundStyle(Theme.secondary)
                    if let progress { HStack(spacing: 6) { ProgressView().controlSize(.small); Text(progress).font(Theme.small).foregroundStyle(Theme.secondary) } }
                    if conversion.hasLoose { Button { Task { await finish() } } label: { Label("Finish what is left", icon: "refresh-cw") }.disabled(busy) }
                    if conversion.linearLeft { Button { confirmLinear = true } label: { Label("Move the Linear issues…", icon: "folder-input") }.disabled(busy) }
                    Button(role: .destructive) { confirmUndo = true } label: { Label("Undo the move", icon: "undo-2") }.disabled(busy)
                } else {
                    Text(project.followsLinear ? "Keep this project’s tasks in pm instead of Linear. They keep their identifiers, threads, plans and notes. You see what changes before anything does, and it can be undone." : "The last move was undone.")
                        .font(Theme.small).foregroundStyle(Theme.secondary)
                    if project.followsLinear { Button { reviewing = true } label: { Label("Move to pm…", icon: "folder-input") } }
                }
            } header: { Text("Linear tasks in pm") }
            .sheet(isPresented: $reviewing) { MoveToPmSheet(project: project) { conversion = $0 }.environment(session) }
            .onChange(of: conversion?.status) { Task { await onChanged() } }
            .confirmationDialog("Move the Linear issues?", isPresented: $confirmLinear, titleVisibility: .visible) {
                Button("Move them") { Task { await tellLinear() } }
            } message: { Text("This changes Linear: each converted issue goes to a “Moved to pm” state, made in the team if it is missing (that needs a workspace admin). Closed issues are left as they are, and Undo puts the states back.") }
            .confirmationDialog("Undo the move to pm?", isPresented: $confirmUndo, titleVisibility: .visible) {
                Button("Undo", role: .destructive) { Task { await undo() } }
            } message: { Text("The tasks go back to Linear, comments copied into pm are removed, and the Linear issues go back to the state they were in.") }
        } else {
            Color.clear.frame(height: 0).task { await load() }
        }
    }

    private func load() async {
        conversion = try? await session.get("/projects/\(project.id)/conversion") as Conversion?
        loaded = true
    }

    /// Takes up what a move left behind: the comments and pictures that did not come over, and the Linear issues not yet moved.
    private func finish() async {
        busy = true
        defer { busy = false; progress = nil }
        do {
            conversion = try await MoveToPmRun.followUp(project: project, session: session, retry: true, tellLinear: conversion?.linearStarted == true, comment: false) { progress = $0 }.conversion
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    /// The Linear step alone, for a move made without it.
    private func tellLinear() async {
        busy = true
        defer { busy = false; progress = nil }
        do {
            let step = try await MoveToPmRun.batches("/projects/\(project.id)/convert-linear/linear", body: ["retry": .bool(false), "comment": .bool(false)], session: session) { progress = "Moving the Linear issues to “Moved to pm”… \($0.remaining) to go" }
            conversion = step.conversion
            if !step.failed.isEmpty { session.show(.failure, "Linear would not take: \(step.failed.map(\.externalId).joined(separator: ", ")).") }
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func undo() async {
        busy = true
        defer { busy = false }
        do {
            let undone: Conversion = try await session.client().send("POST", "/projects/\(project.id)/convert-linear/undo")
            conversion = undone
            if let failed = undone.restoreFailed, !failed.isEmpty { session.show(.failure, "Undone, but Linear would not move back: \(failed.map(\.externalId).joined(separator: ", ")).") }
            session.didChangeData()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// The calls of a move, in the order they are made: the move itself, then the comments and pictures, then Linear, each a few tasks at a time.
enum MoveToPmRun {
    struct Outcome { var conversion: Conversion; var content: [ConversionStep.Failure]; var linear: [ConversionStep.Failure] }

    static func batches(_ path: String, body: [String: JSONValue], session: AppSession, onStep: (ConversionStep) -> Void) async throws -> ConversionStep {
        var step: ConversionStep?
        repeat {
            var request = body
            request["after"] = .int(step?.last ?? 0)
            let next: ConversionStep = try await session.client().send("POST", path, body: request)
            onStep(next)
            step = next
        } while (step?.remaining ?? 0) > 0 && (step?.done ?? 0) > 0
        return step!
    }

    static func followUp(project: Project, session: AppSession, retry: Bool, tellLinear: Bool, comment: Bool, onProgress: @escaping (String) -> Void) async throws -> Outcome {
        let base = "/projects/\(project.id)/convert-linear"
        let content = try await batches("\(base)/content", body: ["retry": .bool(retry)], session: session) { onProgress("Copying comments and pictures… \($0.remaining) to go") }
        var conversion = content.conversion
        var linear: [ConversionStep.Failure] = []
        if tellLinear {
            let step = try await batches("\(base)/linear", body: ["retry": .bool(retry), "comment": .bool(comment)], session: session) { onProgress("Moving the Linear issues to “Moved to pm”… \($0.remaining) to go") }
            conversion = step.conversion
            linear = step.failed
        }
        return Outcome(conversion: conversion, content: content.failed, linear: linear)
    }
}

/// Move to pm…: what would change (the dry run), the choices, and then the move with its progress and what did not come over.
struct MoveToPmSheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var project: Project
    var onMoved: (Conversion) -> Void
    @State private var plan: ConversionPlan?
    @State private var problem: String?
    @State private var tellLinear = true
    @State private var comment = false
    @State private var confirmed = false
    @State private var busy = false
    @State private var progress: String?
    @State private var outcome: MoveToPmRun.Outcome?
    @State private var conversion: Conversion?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Move \(project.name) to pm").font(Theme.heading)
            Text("Read this through: it is what will change.").font(Theme.small).foregroundStyle(Theme.secondary)
            if let problem { Text(problem).font(Theme.small).foregroundStyle(Theme.danger) }
            if let plan, outcome == nil {
                VStack(alignment: .leading, spacing: 6) {
                    Text("• \(plan.tasks.total) tasks (\(plan.tasks.open) open, \(plan.tasks.done) closed) become tasks in pm, with the same identifiers (\(plan.teams.map { "\($0.key)-…" }.joined(separator: ", "))), threads, plans and notes.")
                    Text("• \(plan.tasks.withComments) of them have comments and \(plan.tasks.withPictures) have pictures in the description: they are copied into pm.")
                    if plan.relinked.subtasks + plan.relinked.pullRequests > 0 { Text("• \(plan.relinked.subtasks) subtasks and \(plan.relinked.pullRequests) pull requests are pointed at the moved tasks.") }
                    Text("• New tasks in this project are numbered \(plan.taskKey.next)-\(plan.nextNumber) onward, above what Linear used.")
                    Text("• This project stops following Linear, so it is not read again and nothing comes back.")
                    ForEach(plan.problems, id: \.self) { Text($0).foregroundStyle(Theme.danger) }
                }
                .font(Theme.small)
                Toggle("Move each Linear issue to a “Moved to pm” state (made in the team if it is missing; that needs a workspace admin). Issues already closed are left as they are.", isOn: $tellLinear).disabled(busy)
                if tellLinear { Toggle("Also leave a one-line comment on each issue.", isOn: $comment).disabled(busy).padding(.leading, 20) }
                Toggle("I have read this.", isOn: $confirmed).disabled(busy)
            } else if plan == nil && problem == nil {
                HStack(spacing: 6) { ProgressView().controlSize(.small); Text("Asking Linear which numbers it has used…").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            if let progress { HStack(spacing: 6) { ProgressView().controlSize(.small); Text(progress).font(Theme.small).foregroundStyle(Theme.secondary) } }
            if let outcome {
                let failures = outcome.content.map { "\($0.externalId): \(($0.problems ?? []).joined(separator: "; "))" } + outcome.linear.map { "\($0.externalId) in Linear: \($0.error ?? "")" }
                Text(failures.isEmpty ? "Done. Everything came over." : "Done. Some things did not come over:").font(Theme.small)
                ForEach(failures, id: \.self) { Text($0).font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            HStack {
                Spacer()
                Button(outcome == nil ? "Cancel" : "Close") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel).disabled(busy)
                if let outcome, !(outcome.content.isEmpty && outcome.linear.isEmpty) {
                    Button("Try again") { Task { await again() } }.disabled(busy)
                }
                if let plan, outcome == nil {
                    Button { Task { await run() } } label: { Label(busy ? "Moving…" : "Move \(plan.tasks.total) tasks to pm", icon: "folder-input") }
                        .buttonStyle(.prominent).disabled(!confirmed || !plan.ready || busy)
                }
            }
        }
        .padding(18)
        .frame(minWidth: 340, idealWidth: 480)
        .presentationDetents([.large])
        .task { await load() }
    }

    private func load() async {
        do { plan = try await session.get("/projects/\(project.id)/convert-linear") } catch { problem = error.localizedDescription }
    }

    private func run() async {
        busy = true
        defer { busy = false; progress = nil }
        do {
            progress = "Moving the tasks…"
            let made: Conversion = try await session.client().send("POST", "/projects/\(project.id)/convert-linear", body: ["confirm": JSONValue.bool(true)])
            conversion = made
            onMoved(made)
            let done = try await MoveToPmRun.followUp(project: project, session: session, retry: false, tellLinear: tellLinear, comment: comment) { progress = $0 }
            outcome = done
            onMoved(done.conversion)
            session.didChangeData()
        } catch {
            problem = error.localizedDescription
        }
    }

    private func again() async {
        busy = true
        defer { busy = false; progress = nil }
        do {
            let done = try await MoveToPmRun.followUp(project: project, session: session, retry: true, tellLinear: outcome?.conversion.linearStarted == true, comment: comment) { progress = $0 }
            outcome = done
            onMoved(done.conversion)
        } catch {
            problem = error.localizedDescription
        }
    }
}
