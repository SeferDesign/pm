import SwiftUI

/// Needs My Attention: what is waiting on you, by reason (agents, pull requests, reviews, assignments, follow-ups, overdue and in review),
/// most pressing first. The same answer as the web app's page (`GET /attention`); the sidebar lists it, with a count, only while there is something.
struct AttentionScreen: View {
    private static let icons = ["agents": "sparkles", "pull_requests": "git-pull-request", "reviews": "eye", "assigned": "user-round-plus", "follow_up": "hourglass", "overdue": "circle-alert", "in_review": "eye"]
    private static let urgent: Set<String> = ["agents", "pull_requests", "overdue"]

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Needs My Attention", subtitle: "Agents, pull requests, reviews, assignments, follow-ups and overdue tasks.") { EmptyView() }.syncToolbar()
            Divider().overlay(Theme.divider)
            Loaded(load: { session in try await session.get("/attention", query: ["today": Day.today()]) as Attention }) { attention, _ in
                ScrollView {
                    if attention.sections.isEmpty {
                        EmptyNote(text: "Nothing is waiting on you.")
                    } else {
                        LazyVStack(spacing: 0) {
                            ForEach(attention.sections) { section in
                                if section.key == "reviews" {
                                    GroupHeader(title: section.title, count: section.items.count, icon: Self.icons[section.key])
                                    ForEach(section.requests) { request in
                                        ReviewRequestRow(request: request)
                                        Divider().overlay(Theme.divider)
                                    }
                                } else {
                                    TaskSections(sections: [TaskSection(title: section.title, tasks: section.tasks, tint: Self.urgent.contains(section.key) ? Theme.danger : Theme.secondary, icon: Self.icons[section.key])])
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/// A pull request you were asked to review: not a task of pm's, so a tap opens it at GitHub.
private struct ReviewRequestRow: View {
    var request: ReviewRequest

    var body: some View {
        Button {
            if let url = URL(string: request.url) { Platform.open(url) }
        } label: {
            HStack(alignment: .top, spacing: 10) {
                Lucide("git-pull-request", size: 14).foregroundStyle(Theme.accent).padding(.top, 2)
                VStack(alignment: .leading, spacing: 4) {
                    Text(request.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                    HStack(spacing: 6) {
                        Chip("Review requested", icon: "eye", tint: Theme.accent)
                        Text([request.id, request.author.map { "by \($0)" }].compactMap { $0 }.joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.secondary)
                    }
                }
                Spacer()
                Lucide("external-link", size: 12).foregroundStyle(Theme.tertiary)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Review requested: \(request.title), \(request.id)")
        .accessibilityHint("Opens the pull request at GitHub")
    }
}
