import SwiftUI
import SeferUI
import SeferBrand

/// Who an email is from, who it went to, who was copied and when (SDC-255): a conversation row or one message of it.
struct EmailHeaderView: View {
    var from: String
    var to: [EmailAddress]?
    var cc: [EmailAddress]?
    var times: EmailTimes

    private func row(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label).foregroundStyle(Theme.tertiary).frame(width: 36, alignment: .leading)
            Text(value).foregroundStyle(Theme.secondary).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            row("From", from)
            if let to, !to.isEmpty { row("To", EmailAddress.list(to, full: true)) }
            if let cc, !cc.isEmpty { row("Cc", EmailAddress.list(cc, full: true)) }
            if let sent = times.sent { row("Sent", [sent, times.received.map { "received \($0)" }].compactMap { $0 }.joined(separator: ", ")) }
        }
        .font(Theme.small)
        .accessibilityElement(children: .combine)
    }
}

/// One message of a conversation: its header, and its text. The earlier ones are folded to a line.
struct EmailMessageView: View {
    var message: EmailMessage
    @State var open: Bool

    private var preview: String { message.text.split(whereSeparator: \.isWhitespace).joined(separator: " ") }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { open.toggle() } label: {
                HStack(spacing: 6) {
                    Lucide(open ? "chevron-down" : "chevron-right", size: 12).foregroundStyle(Theme.tertiary)
                    Text(message.sent ? "You" : message.fromName).font(Theme.small.weight(.medium)).foregroundStyle(Theme.primary)
                    Text(message.times.sent ?? "").font(Theme.small).foregroundStyle(Theme.secondary)
                    if !open { Text(preview).font(Theme.small).foregroundStyle(Theme.tertiary).lineLimit(1) }
                    Spacer(minLength: 0)
                    if !open, message.attachments?.isEmpty == false { Lucide("paperclip", size: 12).foregroundStyle(Theme.tertiary) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(message.sent ? "You" : message.fromName), \(message.times.sent ?? ""). \(message.attachments?.isEmpty == false ? "Has attachments. " : "")\(open ? "Shown" : "Folded")")
            .accessibilityHint(open ? "Folds the message" : "Shows the message")
            if open {
                EmailHeaderView(from: message.fromEmail.map { EmailAddress(name: message.fromName, email: $0).full } ?? message.fromName, to: message.to, cc: message.cc, times: message.times)
                Hairline()
                Text(message.text.isEmpty ? "(no text)" : message.text).font(Theme.body).foregroundStyle(Theme.primary).textSelection(.enabled)
                EmailAttachmentsView(message: message)
            }
        }
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Theme.radiusMedium).fill(Theme.hover))
    }
}

/// The files attached to a message (SDC-336), by name. pm doesn't fetch them: each opens the message where the account's email links open.
struct EmailAttachmentsView: View {
    @Environment(\.openURL) private var openURL
    var message: EmailMessage

    var body: some View {
        if let attachments = message.attachments, !attachments.isEmpty {
            FlowLayout(spacing: 6) {
                // By position: two files on one message can share a name.
                ForEach(Array(attachments.enumerated()), id: \.offset) { _, attachment in
                    Button { if let url = message.link { openURL(url) } } label: { Chip(attachment.filename, icon: "paperclip") }
                        .buttonStyle(.plain)
                        .help("\(attachment.filename): open in \(message.opensAt)")
                        .accessibilityLabel("Attachment \(attachment.filename)").accessibilityHint("Opens the email in \(message.opensAt)")
                }
            }
        }
    }
}

/// Set an email aside until tomorrow, next week or a day you pick (SDC-255). It leaves Needs Me until then and comes back that day, or sooner if someone
/// writes in it. Gmail's own snooze is not in its API, so this is pm's: the email stays in your Gmail inbox. `snoozed` is a set-aside one, which can also be woken.
struct EmailSnoozeMenu: View {
    @Environment(AppSession.self) private var session
    var email: Email
    /// Runs once the snooze is set (or removed): the row leaves, or the window closes.
    var done: () -> Void = {}
    @State private var picking = false

    private var sleeping: Bool { email.snoozedUntil != nil && email.woke != true }

    private func snooze(_ choice: SnoozeChoice?) { Task { if await session.snooze(email, until: choice?.day, at: choice?.moment) { done() } } }

    var body: some View {
        Menu {
            SnoozeMenuItems(choose: { snooze($0) }, pick: { picking = true }, wake: sleeping ? { snooze(nil) } : nil)
                .menuIcons()
        } label: { Lucide("moon", size: 12).foregroundStyle(sleeping ? Theme.accent : Theme.secondary).padding(6) }
        .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
        .help(sleeping ? "Snoozed until \(SnoozeChoice.text(day: email.snoozedUntil, moment: email.snoozedAt)): change the snooze" : "Snooze: set aside until a time or a day. Only in pm")
        .accessibilityLabel(sleeping ? "Change the snooze of \(email.subject)" : "Snooze \(email.subject)")
        .sheet(isPresented: $picking) {
            SnoozeTimeSheet(subject: email.subject, note: "It leaves Needs Me until then, or until someone writes in it. Only in pm: it stays in your Gmail inbox.", current: email.snoozedAt) { snooze($0) }
        }
    }
}

/// The two windows behind "Task" (SDC-255): the New task form started from the email, with the client it is probably for, and a search to connect a task that is
/// already there. Once a task is made or picked the email is connected to it, and `changed` runs.
private struct EmailTaskSheets: ViewModifier {
    @Environment(AppSession.self) private var session
    var email: Email
    @Binding var draft: EmailTaskDraft?
    @Binding var linking: Bool
    var changed: () -> Void

    func body(content: Content) -> some View {
        content
            .sheet(item: $draft) { draft in
                NewTaskView(
                    clientSlug: draft.client?.slug, prefill: draft.body, prefillTitle: draft.title,
                    clientHint: draft.client.map { "Client: \($0.reason.trimmingCharacters(in: CharacterSet(charactersIn: ".")))." }, clientAlternatives: draft.alternatives,
                    onCreated: { id in if await session.linkEmail(email, task: id, quietly: true) { changed() } }
                ).environment(session)
            }
            .sheet(isPresented: $linking) { EmailLinkTaskSheet(email: email, changed: changed).environment(session) }
    }
}

extension View {
    fileprivate func emailTaskSheets(for email: Email, draft: Binding<EmailTaskDraft?>, linking: Binding<Bool>, changed: @escaping () -> Void) -> some View {
        modifier(EmailTaskSheets(email: email, draft: draft, linking: linking, changed: changed))
    }
}

extension AppSession {
    /// Reads what a task from this email starts with, for the form to open on.
    fileprivate func startEmailTask(_ email: Email) async -> EmailTaskDraft? {
        do { return try await emailTaskDraft(email) } catch { show(.failure, error.localizedDescription); return nil }
    }
}

/// Make a task from an email, or connect it to one that is there (SDC-255). The form starts with the subject, who it is from and the start of the latest
/// message, and the client picked from who is on it (the Biz client's addresses and domains, and the clients earlier emails were connected to).
struct EmailTaskMenu: View {
    @Environment(AppSession.self) private var session
    var email: Email
    /// Runs once a task is connected (the conversation lists it).
    var changed: () -> Void = {}
    @State private var draft: EmailTaskDraft?
    @State private var linking = false

    var body: some View {
        Menu {
            Group {
                Section {
                    Button("Create a task from this email…", icon: "list-plus") { Task { draft = await session.startEmailTask(email) } }
                    Button("Connect to an existing task…", icon: "link") { linking = true }
                }
            }
            .menuIcons()
        } label: { Label("Task", icon: "list-checks") }
        .menuStyle(.button).buttonStyle(.quiet).fixedSize()
        .help("Make a task from this email, or connect one that is there")
        .accessibilityLabel("Task for \(email.subject)")
        .emailTaskSheets(for: email, draft: $draft, linking: $linking, changed: changed)
    }
}

/// Search the tasks pm keeps and pick the one this email belongs to.
private struct EmailLinkTaskSheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var email: Email
    var changed: () -> Void
    @State private var query = ""
    @State private var found: [PMTask] = []
    @State private var searched = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Connect to a task").font(Theme.heading)
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            Text(email.subject).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
            TextField("Search tasks", text: $query).textFieldStyle(.roundedBorder)
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(found) { task in
                        Button {
                            Task { if await session.linkEmail(email, task: task.id) { dismiss(); changed() } }
                        } label: {
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                StatusIcon(state: task.shownState, size: 14)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(task.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                                    Text([task.clientName, task.projectName].compactMap { $0 }.joined(separator: ", ")).font(Theme.small).foregroundStyle(Theme.tertiary)
                                }
                                Spacer(minLength: 8)
                            }
                            .padding(.vertical, 6).padding(.horizontal, 4).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Connect to \(task.title)")
                    }
                    if found.isEmpty {
                        Text(query.trimmingCharacters(in: .whitespaces).count < 2 ? "Type at least two letters of its title." : searched ? "No task found." : "Searching…")
                            .font(Theme.small).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 6)
                    }
                }
            }
            .frame(minHeight: 160)
        }
        .padding(18)
        .frame(minWidth: 380, idealWidth: 460)
        .background(Theme.canvas)
        .task(id: query) {
            let text = query.trimmingCharacters(in: .whitespaces)
            guard text.count >= 2 else { found = []; searched = false; return }
            try? await Task.sleep(for: .milliseconds(250))
            if Task.isCancelled { return }
            let result = (try? await session.get("/search", query: ["q": text]) as SearchResults) ?? .empty
            if Task.isCancelled { return }
            found = Array(result.tasks.prefix(12))
            searched = true
        }
        #if os(iOS)
        .presentationDetents([.large])
        #endif
    }
}

/// The email you snoozed (SDC-255), folded away under the list: each says the day it comes back, and the moon wakes it.
struct SnoozedEmailsView: View {
    var emails: [Email]
    @State private var open = false

    var body: some View {
        if !emails.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Button { open.toggle() } label: {
                    HStack(spacing: 8) {
                        Lucide(open ? "chevron-down" : "chevron-right", size: 12)
                        Lucide("moon", size: 12)
                        Text("\(emails.count) snoozed email\(emails.count == 1 ? "" : "s"): back on the day you chose").font(Theme.small)
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(Theme.secondary).padding(.horizontal, 14).padding(.vertical, 8).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(emails.count) snoozed email\(emails.count == 1 ? "" : "s")").accessibilityHint(open ? "Folds the list" : "Shows the list")
                if open {
                    ForEach(emails) { email in
                        HStack(alignment: .top, spacing: 10) {
                            Lucide("moon", size: 14).foregroundStyle(Theme.accent).padding(.top, 2)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(email.subject).font(Theme.body).foregroundStyle(Theme.primary)
                                Text(["Back \(SnoozeChoice.text(day: email.snoozedUntil, moment: email.snoozedAt))", email.fromName, email.account].compactMap { $0 }.joined(separator: ", ")).font(Theme.small).foregroundStyle(Theme.tertiary)
                            }
                            Spacer(minLength: 8)
                            EmailSnoozeMenu(email: email)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        Hairline()
                    }
                }
            }
        }
    }
}

/// A conversation read from Gmail (as plain text) and a box to answer it (SDC-246). Sending replies in the same conversation; by default it is archived
/// after, so it leaves Needs Me like a finished task. `onSent` runs once the reply is out.
struct EmailThreadView: View {
    @Environment(AppSession.self) private var session
    var email: Email
    var onSent: () -> Void
    /// In a window of its own (not a card): the conversation takes the room there is, with a wide, short box under it.
    var fill = false
    /// Changes when something outside connected a task, so the conversation is read again.
    var refresh = 0
    @Environment(\.dismiss) private var dismiss
    @Environment(AppRouter.self) private var router
    @State private var reload = 0
    @State private var thread: EmailThread?
    @State private var failure: String?
    @State private var text = ""
    @State private var all = false
    @State private var archive = true
    @State private var sending = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let failure {
                Text(failure).font(Theme.small).foregroundStyle(Theme.danger)
            } else if let thread {
                let people = thread.participants
                Text("\(thread.thread.count) message\(thread.thread.count == 1 ? "" : "s")\(people.isEmpty ? "" : " with \(EmailAddress.list(Array(people.prefix(4))))\(people.count > 4 ? " and \(people.count - 4) more" : "")")\(thread.account.map { ", in \($0)" } ?? "")")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
                if let tasks = thread.tasks, !tasks.isEmpty {
                    FlowLayout(spacing: 6) {
                        ForEach(tasks) { task in
                            HStack(spacing: 4) {
                                Button { if fill { dismiss() }; router.openTask(task.id) } label: { Chip(task.title, icon: "list-checks", tint: Theme.accent) }
                                    .buttonStyle(.plain).help("Open the task").accessibilityLabel("Open the task \(task.title)")
                                Button { Task { if await session.unlinkEmail(email, task: task.id) { reload += 1 } } } label: { Lucide("x", size: 10).padding(4) }
                                    .buttonStyle(.plain).foregroundStyle(Theme.tertiary).help("Disconnect it from this email").accessibilityLabel("Disconnect \(task.title) from this email")
                            }
                        }
                    }
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(Array(thread.thread.enumerated()), id: \.element.id) { index, message in
                            EmailMessageView(message: message, open: index == thread.thread.count - 1)
                        }
                    }
                }
                .frame(maxHeight: fill ? .infinity : 320)
                TextEditor(text: $text)
                    .font(Theme.body).scrollContentBackground(.hidden).padding(6)
                    .frame(minHeight: fill ? 72 : 90, maxHeight: fill ? 120 : nil)
                    .background(RoundedRectangle(cornerRadius: Theme.radiusMedium).fill(Theme.hover))
                    .accessibilityLabel("Your reply")
                if let going = all ? thread.replyAll : thread.reply, !going.to.isEmpty {
                    Text("Replying to \(EmailAddress.list(going.to))\(going.cc.isEmpty ? "" : ", copying \(EmailAddress.list(going.cc))")").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                HStack(spacing: 14) {
                    Toggle("Reply all", isOn: $all)
                    Toggle("Archive after sending", isOn: $archive)
                    Spacer()
                    Button {
                        Task {
                            sending = true
                            if await session.reply(to: email, body: text, all: all, archive: archive) { onSent() }
                            sending = false
                        }
                    } label: { Label(sending ? "Sending…" : "Send", icon: "send") }
                        .buttonStyle(.prominent).disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .keyboardShortcut(.return, modifiers: .command)
                }
                .font(Theme.small)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, minHeight: 60)
            }
        }
        .frame(maxHeight: fill ? .infinity : nil, alignment: .top)
        .task(id: "\(email.key)/\(refresh)/\(reload)") {
            do { thread = try await session.emailThread(email) } catch { failure = error.localizedDescription }
        }
    }
}

/// One conversation in a window: read it, reply, or archive it.
private struct EmailSheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var email: Email
    /// Bumped when a task is connected, so the conversation lists it.
    @State private var round = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(email.subject).font(Theme.heading).foregroundStyle(Theme.primary)
                Spacer()
                Button { dismiss() } label: { Lucide("x", size: 14).frame(width: 28, height: 28).contentShape(Rectangle()) }
                    .buttonStyle(.plain).keyboardShortcut(.cancelAction).help("Close").accessibilityLabel("Close")
            }
            EmailHeaderView(from: email.fromEmail.map { EmailAddress(name: email.fromName, email: $0).full } ?? email.fromName, to: email.to, cc: email.cc, times: email.times)
            EmailThreadView(email: email, onSent: { dismiss() }, fill: true, refresh: round)
            Hairline()
            HStack {
                Button { Task { if await session.archive(email) { dismiss() } } } label: { Label("Archive", icon: "archive") }.buttonStyle(.quiet)
                Button { Task { if await session.trash(email) { dismiss() } } } label: { Label("Delete", icon: "trash-2") }.buttonStyle(.quiet).help("Move to Trash: Gmail empties it after 30 days")
                EmailSnoozeMenu(email: email) { dismiss() }
                EmailTaskMenu(email: email) { round += 1 }
                Spacer()
            }
        }
        .padding(18)
        #if os(macOS)
        // Room to read: wide, and tall enough for a few messages above a short reply box.
        .frame(minWidth: 640, idealWidth: 900, minHeight: 520, idealHeight: 740)
        #else
        .frame(minWidth: 380, idealWidth: 520, minHeight: 360)
        #endif
        .background(Theme.canvas)
        .overlay(alignment: .bottom) { BannerView().padding(.bottom, 56) }
        #if os(iOS)
        .presentationDetents([.large])
        #endif
    }
}

/// A conversation in your inbox: a tap opens it (read and reply), and the archive button takes it out of the inbox.
struct EmailRow: View {
    @Environment(AppSession.self) private var session
    var email: Email
    @State private var open = false

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Button { open = true } label: {
                HStack(alignment: .top, spacing: 10) {
                    Lucide(email.unread ? "mail" : "mail-open", size: 14).foregroundStyle(email.unread ? Theme.accent : Theme.tertiary).padding(.top, 2)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(email.subject).font(email.unread ? Theme.body.weight(.semibold) : Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                        if !email.snippet.isEmpty {
                            Text(email.snippet).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2).multilineTextAlignment(.leading)
                        }
                        Text(email.summary).font(Theme.small).foregroundStyle(Theme.tertiary)
                    }
                    Spacer(minLength: 8)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(email.unread ? "Unread email" : "Email") from \(email.fromName): \(email.subject)")
            .accessibilityHint("Opens the conversation")
            EmailSnoozeMenu(email: email)
            Button { Task { await session.archive(email) } } label: { Lucide("archive", size: 12).padding(6) }
                .buttonStyle(.quiet).help("Archive").accessibilityLabel("Archive \(email.subject)")
            Button { Task { await session.trash(email) } } label: { Lucide("trash-2", size: 12).padding(6) }
                .buttonStyle(.quiet).help("Delete: move to Trash").accessibilityLabel("Delete \(email.subject)")
        }
        .padding(.horizontal, Theme.rowInset).padding(.vertical, 10)
        .sheet(isPresented: $open) { EmailSheet(email: email) }
    }
}

/// An email in your inbox: Reply opens the conversation and a box to answer it (archiving it once sent), Archive takes it out of the inbox, Delete moves it to Trash.
struct EmailDecisionCard: View {
    @Environment(AppSession.self) private var session
    var email: Email
    var item: DecisionItem
    var decided: () -> Void
    @State private var replying = false
    @State private var snoozing = false
    @State private var tasking = false
    @State private var pickingTime = false
    @State private var draft: EmailTaskDraft?
    @State private var linking = false
    /// What the newest message says, read when the card shows; Gmail's snippet until then.
    @State private var latest = ""
    @State private var read = false
    @State private var recommendation = RecommendationState()

    private var recommendationKey: String? { read ? "\(item.key)\n\(latest)" : nil }
    @State private var newest: EmailMessage?

    private var actions: [DecisionAction] {
        if snoozing {
            return SnoozeChoice.choices().map { choice in
                DecisionAction(title: choice.title, icon: choice.icon, help: choice.note()) { Task { if await session.snooze(email, until: choice.day, at: choice.moment) { decided() } } }
            } + [
                DecisionAction(title: "Pick a time…", icon: "calendar-clock") { pickingTime = true; snoozing = false },
                DecisionAction(title: "Cancel", icon: "x") { snoozing = false }
            ]
        }
        if tasking {
            return [
                DecisionAction(title: "Create task", icon: "list-plus", help: "Start a task from this email, with the client it is probably for") { Task { draft = await session.startEmailTask(email); tasking = false } },
                DecisionAction(title: "Connect to task", icon: "link", help: "Connect this email to a task that is already there") { linking = true; tasking = false },
                DecisionAction(title: "Cancel", icon: "x") { tasking = false }
            ]
        }
        return [
            DecisionAction(title: "Reply", icon: "reply") { replying.toggle() },
            DecisionAction(title: "Archive", icon: "archive") { Task { if await session.archive(email) { decided() } } },
            DecisionAction(title: "Delete", icon: "trash-2", help: "Move to Trash: Gmail empties it after 30 days") { Task { if await session.trash(email) { decided() } } },
            DecisionAction(title: "Task", icon: "list-checks", help: "Make a task from this email, or connect one that is there") { tasking = true },
            DecisionAction(title: "Snooze", icon: "moon", help: "Set aside until a day. Only in pm: it stays in your Gmail inbox") { snoozing = true }
        ]
    }

    var body: some View {
        DecisionLayout(replying: replying) {
            CardHeading(reason: item.reason, title: email.subject, priority: nil) {
                Chip(email.fromName, icon: "mail", tint: Theme.accent)
                if let when = email.whenText { Chip(when) }
                if let account = email.account { Chip(account) }
            }
            EmailHeaderView(from: email.fromEmail.map { EmailAddress(name: email.fromName, email: $0).full } ?? email.fromName, to: email.to, cc: email.cc, times: email.times)
            if replying {
                EmailThreadView(email: email, onSent: decided)
            } else if !latest.isEmpty {
                // The whole of it: Decide's card scrolls.
                Text(latest).font(Theme.body).foregroundStyle(Theme.primary).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            } else if !email.snippet.isEmpty {
                Text(email.snippet).font(Theme.body).foregroundStyle(Theme.secondary).lineLimit(5)
            }
            if !replying, let newest { EmailAttachmentsView(message: newest) }
        } decisions: {
            RecommendationLine(pick: recommendation.pick(for: recommendationKey), pending: recommendation.pending(for: recommendationKey))
            ActionGrid(actions: actions, recommended: snoozing || tasking ? nil : recommendation.pick(for: recommendationKey)?.choice)
        }
        .task {
            let thread = try? await session.emailThread(email)
            latest = thread?.latestText ?? ""
            newest = thread?.thread.last
            read = true
        }
        .recommending(recommendationKey, into: $recommendation, session: session) {
            // Delete is left out: it is never recommended.
            RecommendationRequest(choices: ["Reply", "Archive", "Task", "Snooze"],
                                  context: ["Email: \(email.subject)", "From: \(email.fromName)", email.whenText, latest.isEmpty ? email.snippet : latest].compactMap(\.self).joined(separator: "\n"),
                                  why: item.reason)
        }
        .emailTaskSheets(for: email, draft: $draft, linking: $linking, changed: {})
        .sheet(isPresented: $pickingTime) {
            SnoozeTimeSheet(subject: email.subject, note: "It leaves Needs Me until then, or until someone writes in it. Only in pm: it stays in your Gmail inbox.") { choice in
                Task { if await session.snooze(email, until: choice.day, at: choice.moment) { decided() } }
            }
        }
    }
}
