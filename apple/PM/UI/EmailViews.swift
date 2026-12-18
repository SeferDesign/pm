import SwiftUI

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
            if let sent = times.sent { row("Sent", [sent, times.received.map { "received \($0)" }].compactMap { $0 }.joined(separator: " · ")) }
        }
        .font(Theme.small)
        .accessibilityElement(children: .combine)
    }
}

/// One message of a conversation: its header, and its text. The earlier ones are folded to a line.
private struct EmailMessageView: View {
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
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(message.sent ? "You" : message.fromName), \(message.times.sent ?? ""). \(open ? "Shown" : "Folded")")
            .accessibilityHint(open ? "Folds the message" : "Shows the message")
            if open {
                EmailHeaderView(from: message.fromEmail.map { EmailAddress(name: message.fromName, email: $0).full } ?? message.fromName, to: message.to, cc: message.cc, times: message.times)
                Hairline()
                Text(message.text.isEmpty ? "(no text)" : message.text).font(Theme.body).foregroundStyle(Theme.primary).textSelection(.enabled)
            }
        }
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 8).fill(Theme.hover))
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

    private func snooze(_ day: String?) { Task { if await session.snooze(email, until: day) { done() } } }

    var body: some View {
        Menu {
            Group {
                Section {
                    Button("Tomorrow", icon: "sunrise") { snooze(SnoozeDays.tomorrow) }
                    Button("Next week", icon: "calendar-days") { snooze(SnoozeDays.nextWeek) }
                    Button("Pick a day…", icon: "calendar-clock") { picking = true }
                }
                if sleeping { Section { Button("Wake now", icon: "sun") { snooze(nil) } } }
            }
            .menuIcons()
        } label: { Lucide("moon", size: 12).foregroundStyle(sleeping ? Theme.accent : Theme.secondary).padding(6) }
        .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
        .help(sleeping ? "Snoozed until \(Day.short(email.snoozedUntil ?? "")): change the snooze" : "Snooze: set aside until a day. Only in pm")
        .accessibilityLabel(sleeping ? "Change the snooze of \(email.subject)" : "Snooze \(email.subject)")
        .sheet(isPresented: $picking) { EmailSnoozeDaySheet(email: email) { day in snooze(day) } }
    }
}

/// The day to snooze an email until.
private struct EmailSnoozeDaySheet: View {
    @Environment(\.dismiss) private var dismiss
    var email: Email
    var choose: (String) -> Void
    @State private var day: Date = Day.date(SnoozeDays.tomorrow) ?? .now

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Snooze until").font(Theme.heading)
            Text(email.subject).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2)
            DatePicker("Snooze until", selection: $day, in: (Day.date(SnoozeDays.tomorrow) ?? .now)..., displayedComponents: .date).datePickerStyle(.compact)
            Text("It leaves Needs Me until \(Day.label(Day.string(day))), or until someone writes in it. Only in pm: it stays in your Gmail inbox.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Snooze") { let chosen = Day.string(day); dismiss(); choose(chosen) }.keyboardShortcut(.defaultAction).buttonStyle(.prominent)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 360)
        .presentationDetents([.medium])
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
                                Text(["Back \(Day.short(email.snoozedUntil ?? ""))", email.fromName, email.account].compactMap { $0 }.joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.tertiary)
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
                Text("\(thread.thread.count) message\(thread.thread.count == 1 ? "" : "s")\(people.isEmpty ? "" : " with \(EmailAddress.list(Array(people.prefix(4))))\(people.count > 4 ? " and \(people.count - 4) more" : "")")\(thread.account.map { " · in \($0)" } ?? "")")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(Array(thread.thread.enumerated()), id: \.element.id) { index, message in
                            EmailMessageView(message: message, open: index == thread.thread.count - 1)
                        }
                    }
                }
                .frame(maxHeight: 320)
                TextEditor(text: $text)
                    .font(Theme.body).scrollContentBackground(.hidden).padding(6)
                    .frame(minHeight: 90)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Theme.hover))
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
        .task(id: email.key) {
            do { thread = try await session.emailThread(email) } catch { failure = error.localizedDescription }
        }
    }
}

/// One conversation in a window: read it, reply, or archive it.
private struct EmailSheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var email: Email

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(email.subject).font(Theme.heading).foregroundStyle(Theme.primary)
                Spacer()
                Button { dismiss() } label: { Lucide("x", size: 14).frame(width: 28, height: 28).contentShape(Rectangle()) }
                    .buttonStyle(.plain).keyboardShortcut(.cancelAction).help("Close").accessibilityLabel("Close")
            }
            EmailHeaderView(from: email.fromEmail.map { EmailAddress(name: email.fromName, email: $0).full } ?? email.fromName, to: email.to, cc: email.cc, times: email.times)
            EmailThreadView(email: email) { dismiss() }
            Hairline()
            HStack {
                Button { Task { if await session.archive(email) { dismiss() } } } label: { Label("Archive", icon: "archive") }.buttonStyle(.quiet)
                Button { Task { if await session.trash(email) { dismiss() } } } label: { Label("Delete", icon: "trash-2") }.buttonStyle(.quiet).help("Move to Trash: Gmail empties it after 30 days")
                EmailSnoozeMenu(email: email) { dismiss() }
                Spacer()
            }
        }
        .padding(18)
        .frame(minWidth: 380, idealWidth: 520, minHeight: 360)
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
        .padding(.horizontal, 14).padding(.vertical, 10)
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

    private var actions: [DecisionAction] {
        if snoozing {
            return [
                DecisionAction(title: "Tomorrow", icon: "sunrise") { Task { if await session.snooze(email, until: SnoozeDays.tomorrow) { decided() } } },
                DecisionAction(title: "Next week", icon: "calendar-days") { Task { if await session.snooze(email, until: SnoozeDays.nextWeek) { decided() } } },
                DecisionAction(title: "Cancel", icon: "x") { snoozing = false }
            ]
        }
        return [
            DecisionAction(title: "Reply", icon: "reply") { replying.toggle() },
            DecisionAction(title: "Archive", icon: "archive") { Task { if await session.archive(email) { decided() } } },
            DecisionAction(title: "Delete", icon: "trash-2", help: "Move to Trash: Gmail empties it after 30 days") { Task { if await session.trash(email) { decided() } } },
            DecisionAction(title: "Snooze", icon: "moon", help: "Set aside until a day. Only in pm: it stays in your Gmail inbox") { snoozing = true }
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            CardHeading(reason: item.reason, title: email.subject, priority: nil) {
                Chip(email.fromName, icon: "mail", tint: Theme.accent)
                if let when = email.whenText { Chip(when) }
                if let account = email.account { Chip(account) }
            }
            EmailHeaderView(from: email.fromEmail.map { EmailAddress(name: email.fromName, email: $0).full } ?? email.fromName, to: email.to, cc: email.cc, times: email.times)
            if replying {
                EmailThreadView(email: email, onSent: decided)
            } else if !email.snippet.isEmpty {
                Text(email.snippet).font(Theme.body).foregroundStyle(Theme.secondary).lineLimit(5)
            }
            ActionGrid(actions: actions)
        }
    }
}
