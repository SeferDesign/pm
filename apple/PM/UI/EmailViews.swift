import SwiftUI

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
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(thread.thread) { message in
                            VStack(alignment: .leading, spacing: 4) {
                                Text([message.sent ? "You" : message.fromName, message.whenText].compactMap { $0 }.joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.secondary)
                                Text(message.text.isEmpty ? "(no text)" : message.text).font(Theme.body).foregroundStyle(Theme.primary).textSelection(.enabled)
                            }
                            .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 8).fill(Theme.hover))
                        }
                    }
                }
                .frame(maxHeight: 260)
                TextEditor(text: $text)
                    .font(Theme.body).scrollContentBackground(.hidden).padding(6)
                    .frame(minHeight: 90)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Theme.hover))
                    .accessibilityLabel("Your reply")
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
            Text(([email.summary] + [email.account].compactMap { $0 }).joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.secondary)
            EmailThreadView(email: email) { dismiss() }
            Hairline()
            HStack {
                Button { Task { if await session.archive(email) { dismiss() } } } label: { Label("Archive", icon: "archive") }.buttonStyle(.quiet)
                Button { Task { if await session.trash(email) { dismiss() } } } label: { Label("Delete", icon: "trash-2") }.buttonStyle(.quiet).help("Move to Trash: Gmail empties it after 30 days")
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

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            CardHeading(reason: item.reason, title: email.subject, priority: nil) {
                Chip(email.fromName, icon: "mail", tint: Theme.accent)
                if let when = email.whenText { Chip(when) }
                if let account = email.account { Chip(account) }
            }
            if replying {
                EmailThreadView(email: email, onSent: decided)
            } else if !email.snippet.isEmpty {
                Text(email.snippet).font(Theme.body).foregroundStyle(Theme.secondary).lineLimit(5)
            }
            ActionGrid(actions: [
                DecisionAction(title: "Reply", icon: "reply") { replying.toggle() },
                DecisionAction(title: "Archive", icon: "archive") { Task { if await session.archive(email) { decided() } } },
                DecisionAction(title: "Delete", icon: "trash-2", help: "Move to Trash: Gmail empties it after 30 days") { Task { if await session.trash(email) { decided() } } }
            ])
        }
    }
}
