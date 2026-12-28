import SwiftUI
import SeferUI
import SeferBrand

/// What GitHub says about one of a task's pull requests, opened from its link: beside the page (the pane a task and an event open in) on the
/// Mac and iPad, a sheet on the iPhone. Read when it opens, with the task's account. It only shows: re-running checks and sending an agent back
/// to fix them stay with the task's Agents section.
struct PullRequestView: View {
    var ref: PullRequestRef
    @Environment(AppRouter.self) private var router
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    var body: some View {
        VStack(spacing: 0) {
            // On the Mac the Close button is in the window's toolbar; on the iPhone the sheet has its own.
            #if !os(macOS)
            if sizeClass == .regular { closeBar }
            #endif
            Loaded(load: { [ref] session in
                try await session.get("/tasks/\(ref.taskId)/pull-request", query: ["url": ref.url]) as PullRequestDetails
            }) { details, _ in
                PullRequestBody(details: details, address: ref.url)
            }
            .id(ref.id)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
        #if os(macOS)
        .paneToolbar(help: "Close the pull request (Esc)") { router.selectedPullRequest = nil }
        #endif
    }

    #if !os(macOS)
    private var closeBar: some View {
        HStack {
            Text("Pull request").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
            Spacer()
            Button { router.selectedPullRequest = nil } label: { Lucide("panel-right", size: 16) }
                .buttonStyle(.quiet).accessibilityLabel("Close").keyboardShortcut(.cancelAction).help("Close the pull request (Esc)")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .overlay(alignment: .bottom) { Hairline() }
    }
    #endif
}

struct PullRequestBody: View {
    var details: PullRequestDetails
    var address: String

    private var stateTone: Color {
        switch details.state {
        case "merged": Theme.accent
        case "closed": Theme.danger
        default: details.draft == true ? Theme.secondary : Theme.success
        }
    }

    private var stateIcon: String {
        switch details.state {
        case "merged": "git-merge"
        case "closed": "git-pull-request-closed"
        default: "git-pull-request"
        }
    }

    private func tone(_ checks: String) -> Color { checks == "passing" ? Theme.success : checks == "failing" ? Theme.danger : Theme.secondary }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                if !details.checksByNeed.isEmpty { checks }
                if let reviewers = details.reviewers, !reviewers.isEmpty { reviewersSection(reviewers) }
                if let threads = details.threads, !threads.isEmpty { commentsSection(threads) }
                if let text = details.body?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                    section("Description") { MarkdownView(source: text, taskChips: false) }
                }
                if let url = URL(string: details.url.isEmpty ? address : details.url) {
                    Link(destination: url) { Label("Open on GitHub", icon: "external-link").labelStyle(.titleAndIcon) }.buttonStyle(.quiet)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            (Text(details.title) + Text("  \(PullRequestRef.label(details.url))").foregroundStyle(Theme.tertiary))
                .font(Theme.title).foregroundStyle(Theme.primary).textSelection(.enabled)
            FlowLayout(spacing: 8) {
                Chip(details.stateText, icon: stateIcon, tint: stateTone)
                if let author = details.author, let happened = details.happened {
                    Text("\(author) \(happened.verb) \(happened.moment.formatted(.relative(presentation: .named)))").foregroundStyle(Theme.secondary)
                }
            }
            .font(Theme.small)
            if let head = details.headRef, let base = details.baseRef {
                HStack(spacing: 6) {
                    Lucide("git-branch", size: 13).accessibilityHidden(true)
                    Text("\(head) → \(base)").font(BrandFont.sized(11, .caption, design: .monospaced)).textSelection(.enabled)
                }
                .foregroundStyle(Theme.secondary)
                .accessibilityElement(children: .combine)
            }
            if details.additions != nil {
                (Text("+\(details.additions ?? 0)").foregroundStyle(Theme.success) + Text(" ") + Text("−\(details.deletions ?? 0)").foregroundStyle(Theme.danger)
                    + Text(", \(count(details.changedFiles, "file")), \(count(details.commitCount, "commit"))").foregroundStyle(Theme.secondary))
                    .font(Theme.small)
            }
            if let labels = details.labels, !labels.isEmpty {
                FlowLayout(spacing: 6) { ForEach(labels, id: \.self) { Chip($0) } }
            }
            // What is wrong or right, in words (never colour alone).
            if details.isLive {
                let facts = [details.standing.checksText, details.standing.reviewText, details.standing.conflictText, details.standing.threadsText].compactMap { $0 }
                if !facts.isEmpty {
                    FlowLayout(spacing: 10) {
                        ForEach(facts, id: \.self) { fact in
                            Text(fact).foregroundStyle(details.standing.problemTexts.contains(fact) ? Theme.danger : fact.hasSuffix("passing") || fact == "Approved" ? Theme.success : Theme.secondary)
                        }
                    }
                    .font(Theme.small.weight(.medium))
                }
            }
        }
    }

    private func count(_ number: Int?, _ word: String) -> String { "\(number ?? 0) \(word)\(number == 1 ? "" : "s")" }

    private var checks: some View {
        section("Checks, \(details.checkSummary)") {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(details.checksByNeed) { check in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Lucide(check.icon, size: 14).foregroundStyle(tone(check.state)).accessibilityLabel(check.text)
                        if let link = check.url.flatMap(URL.init(string:)) {
                            Link(check.name, destination: link).foregroundStyle(Theme.primary)
                        } else {
                            Text(check.name)
                        }
                    }
                    .font(Theme.body)
                }
                if let url = details.dispatchUrl.flatMap(URL.init(string:)) {
                    Link(destination: url) { Label(details.prChecks == "pending" ? "Watch in Dispatch" : "Open in Dispatch", icon: "rocket").labelStyle(.titleAndIcon) }.buttonStyle(.quiet)
                }
            }
        }
    }

    private func reviewersSection(_ reviewers: [PullRequestDetails.Reviewer]) -> some View {
        section("Reviewers") {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(reviewers) { reviewer in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Lucide(reviewer.icon, size: 14)
                            .foregroundStyle(reviewer.state == "approved" ? Theme.success : reviewer.state == "changes_requested" ? Theme.danger : Theme.secondary)
                            .accessibilityHidden(true)
                        (Text(reviewer.name) + Text("  \(reviewer.text)").foregroundStyle(Theme.secondary))
                    }
                    .font(Theme.body)
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    private func commentsSection(_ threads: [PullRequestDetails.ReviewThread]) -> some View {
        section("Open comments") {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(threads.prefix(5).enumerated()), id: \.offset) { _, thread in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(thread.place).font(BrandFont.sized(11, .caption, design: .monospaced)).foregroundStyle(Theme.secondary)
                        if let first = thread.comments?.first {
                            (Text(first.author).fontWeight(.medium) + Text(" \(first.body)")).font(Theme.body).lineLimit(3)
                        }
                    }
                    .padding(.horizontal, 10).padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider, lineWidth: 1))
                }
                if threads.count > 5 { Text("And \(threads.count - 5) more on GitHub.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title.uppercased()).font(Theme.small.weight(.semibold)).foregroundStyle(Theme.secondary).accessibilityAddTraits(.isHeader)
            content()
        }
    }
}

/// A pull request's address in a row, opening what GitHub says about it beside the page (a sheet on the iPhone) instead of leaving pm. A
/// pull request pm cannot read (Bitbucket's) stays a link out.
struct PullRequestButton<Label: View>: View {
    @Environment(AppRouter.self) private var router
    var taskId: Int
    var url: String?
    @ViewBuilder var label: () -> Label

    var body: some View {
        if let url, PullRequestRef.readsLive(url) {
            Button { router.selectedPullRequest = PullRequestRef(taskId: taskId, url: url) } label: { label() }
                .buttonStyle(.plain)
        } else if let link = url.flatMap(URL.init(string:)) {
            Link(destination: link) { label() }
        } else {
            label()
        }
    }
}
