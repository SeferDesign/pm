import SwiftUI
import SeferUI
import SeferBrand

/// What a finished run left to read: warnings, its review and its screenshots.
struct OvernightReportView: View {
    var run: OvernightRun

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let error = run.error { Text(error).font(Theme.small).foregroundStyle(Theme.danger) }
            ForEach(run.warnings, id: \.self) { Label($0, icon: "triangle-alert").font(Theme.small.weight(.medium)).foregroundStyle(Theme.danger) }
            if let text = run.report?.text, !text.isEmpty {
                MarkdownView(source: text, taskChips: false).fixedSize(horizontal: false, vertical: true)
            }
            if !run.pictures.isEmpty {
                CaptionedPictures(pictures: run.pictures)
                    .environment(\.pictureGallery, run.pictures.map { GalleryPicture(alt: $0.alt, url: $0.url) })
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A run under its row on Needs Me: what it left, and the run's own choices.
struct OvernightRowExtra: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var run: OvernightRun

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            OvernightReportView(run: run)
            FlowLayout(spacing: 8) {
                if run.offersPullRequest {
                    Button { Task { await session.overnightCall(run, "POST", "/pull-request", done: run.report?.pr == nil ? "Asked the agent to open a pull request" : "Asked the agent to push") } } label: { Label(run.pullRequestTitle, icon: "git-pull-request").labelStyle(.titleAndIcon) }
                        .buttonStyle(.quiet)
                }
                if run.offersComment(source: task.source) {
                    Button { Task { await session.overnightCall(run, "POST", "/comment", done: "Posted the comment") } } label: { Label("Post comment", icon: "message-square").labelStyle(.titleAndIcon) }
                        .buttonStyle(.quiet)
                }
                Button { Task { await session.overnightCall(run, "DELETE") } } label: { Label("Dismiss", icon: "x").labelStyle(.titleAndIcon) }
                    .buttonStyle(.quiet)
            }
        }
        .padding(.leading, 14).padding(.bottom, 10)
    }
}

/// An open run's buttons: start a waiting one now, or take it out of the queue.
struct OvernightWaitingButtons: View {
    @Environment(AppSession.self) private var session
    var run: OvernightRun

    var body: some View {
        if run.status == "queued" {
            Button { Task { await session.overnightCall(run, "POST", "/start") } } label: { Label("Start now", icon: "play").labelStyle(.titleAndIcon) }
                .buttonStyle(.quiet)
        }
        Button { Task { await session.overnightCall(run, "DELETE") } } label: { Label("Cancel", icon: "x").labelStyle(.titleAndIcon) }
            .buttonStyle(.quiet)
    }
}

/// On a task's page: what its overnight run is doing.
struct OvernightStatusLine: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var taskId: Int

    var body: some View {
        if let run = session.overnightRun(task: taskId) {
            FlowLayout(spacing: 8) {
                Label(run.line, icon: "moon-star").font(Theme.small).foregroundStyle(Theme.primary).frame(minHeight: 26)
                if run.status == "queued" || run.status == "running" { OvernightWaitingButtons(run: run) }
                if run.status == "ready" || run.status == "failed" { Button("Review") { router.show(.attention) }.buttonStyle(.quiet) }
            }
        }
    }
}

/// On Today's End of day: what is queued, and the open tasks that could be.
struct TonightQueueView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var candidates: [PMTask]

    var body: some View {
        let queued = session.queuedTonight
        let taken = Set(session.overnight.map(\.taskId))
        let more = Array(candidates.filter { !taken.contains($0.id) }.prefix(5))
        if !queued.isEmpty || !more.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Tonight").font(Theme.heading).foregroundStyle(Theme.primary)
                ForEach(queued) { run in
                    HStack(spacing: 8) {
                        Lucide("moon-star", size: 14).foregroundStyle(Theme.secondary)
                        title(run.task?.title ?? "Task \(run.taskId)", id: run.taskId)
                        if run.status == "running" { Text("Running").font(Theme.small).foregroundStyle(Theme.secondary) }
                        OvernightWaitingButtons(run: run)
                    }
                    .frame(minHeight: 30)
                }
                ForEach(more) { task in
                    HStack(spacing: 8) {
                        Color.clear.frame(width: 14, height: 1)
                        title(task.title, id: task.id).foregroundStyle(Theme.secondary)
                        Button { router.tonight = task } label: { Label("Tonight", icon: "moon-star").labelStyle(.titleAndIcon) }
                            .buttonStyle(.quiet).accessibilityLabel("Run \(task.title) tonight")
                    }
                    .frame(minHeight: 30)
                }
            }
            .padding(.horizontal, Theme.listInset)
        }
    }

    private func title(_ text: String, id: Int) -> some View {
        Button { router.openTask(id) } label: { Text(text).font(Theme.body).lineLimit(2).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }
            .buttonStyle(.plain)
    }
}

/// "Run tonight": what kind of agent, in which folder, and anything more to tell it.
struct TonightSheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var task: PMTask
    @State private var action = ""
    @State private var repo = ""
    @State private var note = ""
    @State private var busy = false

    private var repos: [String] { task.projectRepos ?? [] }
    private var kinds: [AgentType] {
        [repos.isEmpty ? nil : .coding, task.canResearch ? .research : nil, task.canDesign ? .design : nil].compactMap(\.self)
    }
    private var chosen: String { action.isEmpty ? (kinds.first?.rawValue ?? "") : action }
    /// An open thread is carried on where it is, so there is no folder to choose.
    private var needsFolder: Bool { chosen == "coding" && repos.count > 1 && task.threadStatus == nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Run tonight").font(Theme.title).foregroundStyle(Theme.primary)
            Text(task.title).font(Theme.body).foregroundStyle(Theme.secondary)
            if kinds.isEmpty {
                Text("Set a repository folder on the project first.").font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                FlowLayout(spacing: 8) {
                    RichMenuPicker(selection: Binding(get: { chosen }, set: { action = $0 }), label: "Agent",
                                   options: kinds.map { .init($0.rawValue, $0.title, mark: .symbol($0.icon)) }).fixedSize()
                    if needsFolder {
                        RichMenuPicker(selection: Binding(get: { repo.isEmpty ? repos[0] : repo }, set: { repo = $0 }), label: "Folder",
                                       options: repos.map { .init($0, ($0 as NSString).lastPathComponent, mark: .symbol("folder")) }).fixedSize()
                    }
                }
                TextField("Note for the agent (optional)", text: $note, axis: .vertical).lineLimit(3...8).textFieldStyle(.roundedBorder)
                if task.source != "pm" { Text("Nothing changes in \(task.sourceName) until you say so.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(.quiet).keyboardShortcut(.cancelAction)
                Button { Task { await queue() } } label: { Label("Queue", icon: "moon-star").labelStyle(.titleAndIcon) }
                    .buttonStyle(.prominent).keyboardShortcut(.defaultAction).disabled(busy || kinds.isEmpty)
            }
        }
        .padding(20)
        .frame(minWidth: 320, idealWidth: 440)
        .background(Theme.canvas)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 56) }
        #if os(iOS)
        .presentationDetents([.medium, .large])
        #endif
    }

    private func queue() async {
        busy = true
        defer { busy = false }
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        if await session.queueOvernight(OvernightBody(taskId: task.id, action: chosen, note: trimmed.isEmpty ? nil : trimmed, zone: TimeZone.current.identifier,
                                                      repo: needsFolder ? (repo.isEmpty ? repos[0] : repo) : nil)) {
            dismiss()
        }
    }
}
