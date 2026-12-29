import SwiftUI
import SeferUI
import SeferBrand

/// The task page's card for its open pull request: whether it is ready, what you can do (ask for a change, look at the preview, merge) and
/// the task's screenshots under them.
struct ReviewCardView: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    var pull: TaskPullRequest
    /// GitHub's answer; nil until it is read, or when pm cannot read it.
    var details: PullRequestDetails?
    var artifacts: TaskArtifactsLoader
    /// The AI review of this pull request, unless dismissed.
    var review: AIReview?
    /// A passed review's findings shown from the start (a snapshot test).
    var unfolded = false
    /// Puts the cursor in the composer to tell the agent what to change; nil with no agent to tell.
    var askForChange: (() -> Void)?
    var merged: () -> Void
    @State private var confirming = false
    @State private var merging = false
    @State private var asking = false

    /// The most screenshots the card shows; with more, the page's Artifacts section lists them all.
    static let pictures = 3

    static func shown(_ found: TaskArtifacts?) -> [TaskArtifact] { Array((found?.images ?? []).prefix(pictures)) }

    /// Whether the card already shows everything the task's work left, so the list under the page would only repeat it.
    static func showsAll(_ found: TaskArtifacts?) -> Bool {
        guard let found else { return false }
        let items = found.groups.flatMap(\.items)
        return items.count <= pictures && items.allSatisfy(\.isImage)
    }

    var body: some View {
        let images = Self.shown(artifacts.found)
        VStack(alignment: .leading, spacing: 14) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) {
                    title
                    Spacer(minLength: 12)
                    buttons
                }
                VStack(alignment: .leading, spacing: 10) {
                    title
                    FlowLayout(spacing: 8) { buttons }
                }
            }
            if !images.isEmpty {
                FlowLayout(spacing: 12) {
                    ForEach(images, id: \.url) { picture in MarkdownImageThumb(alt: picture.alt ?? "Screenshot", address: picture.url, within: CGSize(width: 320, height: 148)) }
                }
                .environment(\.pictureGallery, (artifacts.found?.images ?? []).map { GalleryPicture(alt: $0.alt ?? "", url: $0.url) })
                .accessibilityElement(children: .contain)
            }
            if let review {
                Hairline()
                boxed { AIReviewBlock(taskId: task.id, review: review, head: details?.headSha, unfolded: unfolded, again: askReview).id("\(review.id)-\(review.status)") }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay { RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider) }
        .accessibilityElement(children: .contain)
        .confirmationDialog("Merge pull request \(pull.number)?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Merge") { merge() }
        } message: {
            Text(details?.title ?? task.title)
        }
    }

    private var title: some View {
        Text(ReviewCard.title(details, status: pull.status)).font(BrandFont.sized(15, weight: .semibold)).foregroundStyle(Theme.primary)
            .fixedSize().accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var buttons: some View {
        if let askForChange { Button("Ask for a change", action: askForChange).buttonStyle(.quiet).fixedSize() }
        if review == nil && AIReview.canReview(task, url: pull.url) {
            Button(action: askReview) { Label("Review", icon: "scan-search") }.buttonStyle(.quiet).disabled(asking).fixedSize()
        }
        if let preview = details?.previewUrl.flatMap(URL.init(string:)) {
            Button("Open preview") { Platform.open(preview) }.buttonStyle(.quiet).fixedSize()
        }
        if details?.canMerge == true {
            // With findings to send, that is the filled button and Merge steps back.
            if review?.state(head: details?.headSha) == .changes { mergeButton.buttonStyle(.quiet) } else { mergeButton.buttonStyle(.prominent) }
        }
    }

    private var mergeButton: some View {
        Button(merging ? "Merging…" : "Merge") { confirming = true }.disabled(merging).fixedSize()
    }

    private func askReview() {
        asking = true
        Task {
            await session.requestReview(taskId: task.id, url: pull.url)
            asking = false
        }
    }

    private func merge() {
        guard let sha = details?.headSha else { return }
        merging = true
        Task {
            defer { merging = false }
            do {
                let done: MergedPull = try await session.client().send("POST", "/tasks/\(task.id)/pull-request/merge", body: MergePullBody(url: pull.url, headSha: sha))
                session.show(.success, done.message ?? "Merged the pull request")
                merged()
                session.didChangeData()
            } catch {
                session.show(.failure, error.localizedDescription)
                // Pushed to since, or no longer mergeable: read it again.
                merged()
            }
        }
    }
}

/// The task page's subtasks: how many are done, the open ones, and the done ones folded.
struct TaskSubtasksSection: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var task: PMTask
    var subtasks: [PMTask]
    @State private var showsDone = false

    var body: some View {
        let open = subtasks.filter { !$0.isDone }
        let done = subtasks.filter(\.isDone)
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                TaskPageHeading("Subtasks")
                Text("\(done.count) of \(subtasks.count)").font(BrandFont.sized(12)).monospacedDigit().foregroundStyle(Theme.tertiary)
                    .accessibilityLabel("\(done.count) of \(subtasks.count) done")
                Spacer(minLength: 8)
                if task.canHaveSubtasks {
                    Button("Add subtask") { session.subtaskParent = task }.buttonStyle(.plain).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary)
                }
            }
            ForEach(open) { row($0) }
            if !done.isEmpty {
                Button { withAnimation(BrandMotion.fold) { showsDone.toggle() } } label: {
                    HStack(spacing: 12) {
                        Lucide(showsDone ? "chevron-down" : "chevron-right", size: 13).frame(width: 16)
                        Text("\(done.count) done").font(BrandFont.sized(13))
                    }
                    .foregroundStyle(Theme.secondary).frame(minHeight: 32).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(showsDone ? "Expanded" : "Collapsed")
                if showsDone { ForEach(done) { row($0) } }
            }
        }
    }

    private func row(_ subtask: PMTask) -> some View {
        TaskRow(task: subtask, showClient: false, showProject: false, showParent: false)
            .contentShape(Rectangle())
            .onTapGesture { router.select(subtask) }
            .contextMenu { TaskMenu(task: subtask) }
            .padding(.horizontal, -Theme.rowInset)
    }
}

/// A section's quiet heading on the task and client pages.
struct TaskPageHeading: View {
    var text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(BrandFont.sized(12, weight: .semibold)).foregroundStyle(Theme.secondary).accessibilityAddTraits(.isHeader)
    }
}

/// The side column's Notes line: each note on the task opens it; the plus starts one.
struct TaskNotesProperty: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var taskId: Int
    @State private var notes: [PMNote] = []
    @State private var creating = false

    var body: some View {
        Property("Notes") {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(notes) { note in
                    Button { open(note.id) } label: { Text(note.title).lineLimit(1).foregroundStyle(Theme.primary) }.buttonStyle(.plain)
                }
                Button { creating = true } label: { Text("New note").foregroundStyle(Theme.tertiary) }.buttonStyle(.plain)
            }
        }
        .task(id: "\(taskId) \(session.revision)") {
            if let found: [PMNote] = try? await session.get("/notes/pm", query: ["task": String(taskId)]) { notes = found }
        }
        .sheet(isPresented: $creating) {
            NewNoteView(projectId: nil, clientSlug: nil, taskId: taskId) { note in open(note.id) }.environment(session)
        }
    }

    private func open(_ id: Int) {
        router.selectedTaskID = nil
        router.open(.note(id))
    }
}

/// The side column's Source line ("#118", which opens it there) and, on the Mac, the project's folders with a button that copies each path.
struct TaskSourceProperties: View {
    var task: PMTask

    /// "#118" for a GitHub issue or pull request, else its own id ("ENG-12"), else the source's name.
    static func label(_ task: PMTask) -> String {
        guard let external = task.externalId, !external.isEmpty else { return task.sourceName }
        if let mark = external.lastIndex(of: "#") { return String(external[mark...]) }
        // ClickUp's and Jira's ids can be long and say nothing: the name of the place is clearer then.
        return external.count <= 12 ? external : task.sourceName
    }

    var body: some View {
        if task.source != "pm" {
            Property("Source") {
                if let url = task.url.flatMap(URL.init(string:)) {
                    Link(destination: SourceLinks.destination(for: url, source: task.source)) {
                        HStack(spacing: 6) { SourceLogo(source: task.source, size: 13); Text(Self.label(task)).foregroundStyle(Theme.primary) }
                    }
                    .help("Open in \(task.sourceName)").accessibilityLabel("Open \(Self.label(task)) in \(task.sourceName)")
                } else {
                    HStack(spacing: 6) { SourceLogo(source: task.source, size: 13); Text(Self.label(task)) }
                }
            }
        }
        #if os(macOS)
        let folders = task.projectRepos ?? task.projectRepoPath.map { [$0] } ?? []
        if !folders.isEmpty { Property("Folder") { RepoFolders(paths: folders, wraps: true) } }
        #endif
    }
}
