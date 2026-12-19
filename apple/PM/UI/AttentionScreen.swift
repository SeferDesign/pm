import SwiftUI

/// Needs Me: what is waiting on you, by reason (agents, work they left unsaved, pull requests, reviews, mentions, replies, assignments, snoozes that ended, follow-ups, overdue and in review),
/// most pressing first. The same answer as the web app's page (`GET /attention`); the sidebar lists it, with a count, only while there is something.
struct AttentionScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    private static let icons = ["agents": "sparkles", "work_left": "triangle-alert", "pull_requests": "git-pull-request", "reviews": "eye", "mentions": "message-square", "email": "mail", "replies": "message-square", "assigned": "user-round-plus", "wrap_up": "git-merge", "woke": "moon", "follow_up": "hourglass", "overdue": "circle-alert", "in_review": "eye"]
    private static let urgent: Set<String> = ["agents", "pull_requests", "overdue"]
    /// What the filters (SDC-281) narrow the page to: why it is there, its client, its project, its source. Kept while you are on the page.
    @State private var filter = AttentionFilter()

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Needs Me") { HStack(spacing: 8) { sweepButton; decideButton } }.syncToolbar()
            Hairline()
            Loaded(load: { session in try await session.get("/attention", query: ["today": Day.today()]) as Attention }) { attention, _ in
                let sections = filter.apply(to: attention.sections)
                VStack(spacing: 0) {
                    filterRow(attention, shown: sections)
                    Hairline()
                    ScrollView {
                        if let notice = attention.emailNotice {
                            Text("Email: \(notice)").font(Theme.small).foregroundStyle(Theme.secondary)
                                .padding(.horizontal, 14).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        SnoozedEmailsView(emails: attention.emailSnoozed ?? [])
                        if sections.isEmpty && filter.isActive && !attention.sections.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Nothing that needs you matches these filters.").font(Theme.body).foregroundStyle(Theme.secondary)
                                Button("Clear filters") { filter = AttentionFilter() }.buttonStyle(.quiet)
                            }
                            .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                        } else if sections.isEmpty {
                            Text("Nothing is waiting on you.").font(.system(size: 20 * Theme.scale, weight: .semibold)).foregroundStyle(Theme.primary)
                                .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            LazyVStack(spacing: 0) {
                                ForEach(sections) { section in
                                    if section.key == "reviews" {
                                        GroupHeader(title: section.title, count: section.items.count, icon: Self.icons[section.key])
                                        ForEach(section.requests) { request in
                                            ReviewRequestRow(request: request)
                                            Hairline()
                                        }
                                    } else if section.key == "mentions" {
                                        GroupHeader(title: section.title, count: section.items.count, icon: Self.icons[section.key])
                                        ForEach(section.mentions) { mention in
                                            MentionRow(mention: mention)
                                            Hairline()
                                        }
                                    } else if section.key == "email" {
                                        GroupHeader(title: section.title, count: section.items.count, icon: Self.icons[section.key])
                                        ForEach(section.emails) { email in
                                            EmailRow(email: email)
                                            Hairline()
                                        }
                                    } else if section.key == "wrap_up" {
                                        GroupHeader(title: section.title, count: section.items.count, icon: Self.icons[section.key])
                                        WrapUpRows(items: section.wrapUps) { router.wrapUp($0) }
                                    } else {
                                        TaskSections(sections: [TaskSection(title: section.title, tasks: section.tasks, tint: Self.urgent.contains(section.key) ? Theme.danger : Theme.secondary, icon: Self.icons[section.key])], selectButton: false)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /// The Waiting-on sweep: the follow-ups that are due, one at a time, with a chaser the AI drafts. Only while one is due.
    @ViewBuilder private var sweepButton: some View {
        if session.attention.sections.contains(where: { $0.key == "follow_up" }) {
            Button { router.show(.waitingSweep) } label: { Label("Sweep follow-ups", icon: "hourglass") }
                .buttonStyle(.quiet).help("Go through the follow-ups that are due, one at a time")
        }
    }

    /// One row, as the Tasks page's: Select (every task on the page, not one button above each section) at the left and the filter at the right.
    /// Email on Needs Me (SDC-246) is that filter: "Email Included" or "Email Excluded". Your Gmail inbox joins the list; yours alone, and off until you turn it on.
    private func filterRow(_ attention: Attention, shown: [Attention.Section]) -> some View {
        let tasks = shown.filter { $0.key != "wrap_up" }.flatMap(\.tasks)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if tasks.filter({ !$0.isDone }).count > 1 {
                    SelectModeButton(on: session.bulk.selecting) { if session.bulk.selecting { session.bulk.stop() } else { session.bulk.begin(tasks) } }
                        .inLine()
                }
                Spacer(minLength: 0)
                emailMenu
            }
            filterChips(AttentionFilter.choices(in: attention.sections))
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    /// Why, client, project and source (SDC-281), as chips under Select and the email filter: each is only its icon while nothing is chosen. The
    /// choices are what is on the page now, so there is never one that shows nothing; one you had chosen stays in its list until you clear it.
    @ViewBuilder private func filterChips(_ choices: AttentionFilter.Choices) -> some View {
        if !choices.reasons.isEmpty {
            HStack(spacing: 8) {
                RichMenuPicker(selection: $filter.reason, collapsedAt: "", label: "Why it needs you",
                               options: [.init("", "Any reason", mark: .symbol("list-filter"))] + Self.kept(choices.reasons, filter.reason, none: "") { $0 }.map { .init($0.value, $0.label, detail: "\($0.count)", mark: .symbol(Self.icons[$0.value] ?? "circle")) })
                RichMenuPicker(selection: $filter.client, collapsedAt: "", label: "Client",
                               options: [.init("", "All clients", mark: .symbol("users"))] + Self.kept(choices.clients, filter.client, none: "") { $0 }.map { .init($0.value, $0.label, detail: "\($0.count)", mark: .color(Color(hex: $0.color))) })
                RichMenuPicker(selection: $filter.project, collapsedAt: 0, label: "Project",
                               options: [.init(0, "All projects", mark: .symbol("folder-kanban"))] + Self.kept(choices.projects, filter.project, none: 0) { "Project \($0)" }.map { .init($0.value, $0.label, detail: "\($0.count)", mark: .color(Color(hex: $0.color))) })
                RichMenuPicker(selection: $filter.source, collapsedAt: "", label: "Source",
                               options: [.init("", "All sources", mark: .symbol("layers"))] + Self.kept(choices.sources, filter.source, none: "") { TaskSource.name($0) }.map { .init($0.value, $0.label, detail: "\($0.count)", mark: .source($0.value)) })
                if filter.isActive {
                    Button("Clear") { filter = AttentionFilter() }.buttonStyle(.quiet).accessibilityLabel("Clear filters")
                }
                Spacer(minLength: 0)
            }
        }
    }

    /// A filter's choices with the one chosen kept in the list even when nothing on the page matches it any more.
    private static func kept<V: Hashable & Sendable>(_ choices: [AttentionFilter.Choice<V>], _ chosen: V, none: V, label: (V) -> String) -> [AttentionFilter.Choice<V>] {
        guard chosen != none, !choices.contains(where: { $0.value == chosen }) else { return choices }
        return choices + [.init(value: chosen, label: label(chosen), color: nil, count: 0)]
    }

    /// The email filter (SDC-246): a menu of your Google accounts, each with its email on or off. "Email Included" when any is on.
    private var emailMenu: some View {
        Menu {
            Section("Google accounts to read email from") {
                ForEach(session.googleAccounts) { account in
                    Button { Task { await session.setGoogleUse(account, email: !account.email) } } label: {
                        Label(account.email ? "\(account.login), included" : "\(account.login), off", icon: account.email ? "mail" : "mail-x")
                    }
                    .disabled(account.disabled == true)
                }
            }
            Section {
                Button(session.googleAccounts.isEmpty ? "Connect a Google account" : "Manage Google accounts", icon: "settings") { router.connectionsTab = .accounts; router.show(.connections) }
            }
        } label: {
            OptionChipLabel(title: session.includeEmail ? "Email Included" : "Email Excluded", icon: "mail", on: session.includeEmail)
        }
        .menuIcons().menuStyle(.button).buttonStyle(.plain).fixedSize()
        .help("Choose which Google accounts' email is on this list")
        .accessibilityLabel("Email accounts")
        .accessibilityValue(session.includeEmail ? "Included" : "Excluded")
    }

    /// Decision mode: one item at a time, offered with even a single thing waiting. In the page's title row on every device, not in the Mac's toolbar.
    @ViewBuilder private var decideButton: some View {
        if session.attention.count > 0 {
            Button { session.deciding = true } label: { Label("Decide", icon: "layers") }
                .buttonStyle(.prominent).help("Go through what needs you, one item at a time")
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


/// Someone @-mentioned you: not a task of pm's, so a tap opens it at its source, and "Got it" takes it off the list.
private struct MentionRow: View {
    @Environment(AppSession.self) private var session
    var mention: Mention

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Button {
                if let url = URL(string: mention.url) { Platform.open(url) }
            } label: {
                HStack(alignment: .top, spacing: 10) {
                    SourceLogo(source: mention.source, size: 14).padding(.top, 2)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(mention.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                        if !mention.summary.isEmpty {
                            Text(mention.summary).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2).multilineTextAlignment(.leading)
                        }
                        HStack(spacing: 6) {
                            Chip("Mentioned you", icon: "message-square", tint: Theme.accent)
                            Text([mention.ref, mention.whenText].compactMap { $0 }.joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.tertiary)
                        }
                    }
                    Spacer(minLength: 8)
                    Lucide("external-link", size: 12).foregroundStyle(Theme.tertiary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(mention.by.map { "\($0) mentioned you" } ?? "Mentioned you"): \(mention.title)")
            .accessibilityHint("Opens it at \(mention.source.capitalized)")
            Button { Task { await session.dismissMention(mention) } } label: { Lucide("x", size: 12).padding(6) }
                .buttonStyle(.quiet).help("Got it: remove from this list").accessibilityLabel("Dismiss the mention of you in \(mention.title)")
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }
}
