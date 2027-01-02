import Foundation

/// Someone on an email: `"Dana Lee" <dana@example.com>` as a name (when it has one) and an address.
nonisolated struct EmailAddress: Decodable, Hashable, Sendable {
    var name: String?
    var email: String

    /// "Dana Lee", or the address when there is no name.
    var short: String { name.flatMap { $0.isEmpty ? nil : $0 } ?? email }
    /// "Dana Lee <dana@example.com>", as a header reads.
    var full: String { name.flatMap { $0.isEmpty || $0 == email ? nil : $0 }.map { "\($0) <\(email)>" } ?? email }

    static func list(_ addresses: [EmailAddress]?, full: Bool = false) -> String {
        (addresses ?? []).map { full ? $0.full : $0.short }.joined(separator: ", ")
    }
}

/// When an email was written and, when Gmail got it a different time (two minutes apart or more), when it arrived (SDC-255).
nonisolated struct EmailTimes: Equatable, Sendable {
    var sent: String?
    var received: String?

    init(sentAt: String?, at: String?) {
        let sentDate = sentAt.flatMap(ISO8601DateFormatter.moment)
        let atDate = at.flatMap(ISO8601DateFormatter.moment)
        sent = (sentDate ?? atDate).map { Self.text($0) }
        if let sentDate, let atDate, abs(atDate.timeIntervalSince(sentDate)) >= 120 { received = Self.text(atDate) } else { received = nil }
    }

    /// "Thu, Dec 17, 3:42 PM" (with the year when it is not this one).
    static func text(_ date: Date, now: Date = .now) -> String {
        let sameYear = Calendar.current.isDate(date, equalTo: now, toGranularity: .year)
        let format = Date.FormatStyle().weekday(.abbreviated).month(.abbreviated).day()
        return date.formatted(sameYear ? format.hour().minute() : format.year().hour().minute())
    }
}

/// A conversation in your Gmail inbox, as Needs Me lists it when you include email (SDC-246). Read from Gmail when the page loads and never
/// saved: archiving or replying is done at Gmail.
nonisolated struct Email: Decodable, Hashable, Identifiable, Sendable {
    var id: String
    /// The Google account in pm that the conversation belongs to (the address's own path on the server).
    var accountId: Int
    var account: String?
    var subject: String
    var fromName: String
    var fromEmail: String?
    var snippet: String
    var at: String?
    var unread: Bool
    /// Who it was addressed to and copied, and when it was written (SDC-255). Gmail's own Date header; `at` is when Gmail got it.
    var to: [EmailAddress]?
    var cc: [EmailAddress]?
    var sentAt: String?
    var messages: Int?
    /// Its snooze has ended (set aside in pm until a day, SDC-255); `snoozedUntil` is that day, also on a snoozed one.
    var woke: Bool?
    var snoozedUntil: String?
    /// The moment it comes back when the snooze is to a time of day.
    var snoozedAt: String?

    var times: EmailTimes { EmailTimes(sentAt: sentAt, at: at) }

    /// Unique across accounts.
    var key: String { "\(accountId):\(id)" }

    /// "Dana Lee · 25 minutes ago · 3 messages".
    var summary: String {
        [woke == true ? "Snooze ended" : nil, fromName, whenText, (messages ?? 0) > 1 ? "\(messages ?? 0) messages" : nil].compactMap { $0 }.joined(separator: ", ")
    }
    /// "25 minutes ago".
    var whenText: String? {
        at.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
    }
}

/// A conversation opened (`GET /email/:account/:thread`): its messages as plain text, oldest first. Nothing from an email is shown as HTML.
nonisolated struct EmailThread: Decodable, Sendable {
    var thread: [EmailMessage]
    /// What the newest message says, without the messages it quotes or its signature (SDC-306).
    var latestText: String?
    /// The Google account it is in (your address).
    var account: String?
    /// Who a reply goes to, and who a reply to all adds (SDC-255).
    var reply: EmailRecipients?
    var replyAll: EmailRecipients?
    /// The tasks it is connected to (SDC-255).
    var tasks: [EmailTask]?

    /// Everyone on it but you, once each.
    var participants: [EmailAddress] {
        var seen = Set<String>([(account ?? "").lowercased()])
        var found: [EmailAddress] = []
        for message in thread {
            for address in [EmailAddress(name: message.fromName, email: message.fromEmail ?? "")] + (message.to ?? []) + (message.cc ?? []) {
                let key = address.email.lowercased()
                if !key.isEmpty, seen.insert(key).inserted { found.append(address) }
            }
        }
        return found
    }
}

/// A task a conversation is connected to, as the conversation lists it.
nonisolated struct EmailTask: Decodable, Hashable, Identifiable, Sendable {
    var id: Int
    var title: String
    var state: String?
    var client: String?
}

/// A conversation connected to a task, as the task lists it: pm keeps the subject, the sender and when it was connected, never the text.
/// An email answer to what a task is waiting on.
nonisolated struct EmailReply: Codable, Hashable, Sendable {
    var fromName: String
    var at: String
    var url: String?

    var link: URL? { url.flatMap(URL.init(string:)) }
    var text: String? {
        ISO8601DateFormatter.moment(at).map { "New email from \(fromName), \($0.formatted(.relative(presentation: .named, unitsStyle: .wide)))" }
    }
}

nonisolated struct TaskEmail: Decodable, Hashable, Identifiable, Sendable {
    var id: Int
    var accountId: Int
    var threadId: String
    var subject: String?
    var fromName: String?
    var fromEmail: String?
    var createdAt: String?
    var accountLabel: String?
    /// When, and by whom, the reply a waiting task was waiting for was written here.
    var repliedAt: String?
    var replyFrom: String?

    /// The link that opens it where you chose for its account (`url`), and which app that is (`opens_in`): the server builds both.
    var url: String?
    var opensIn: String?

    var link: URL? { url.flatMap(URL.init(string:)) }
    var opensAt: String { GoogleAccountUse.emailClients.first { $0.value == opensIn }?.title ?? GoogleAccountUse.emailClients[0].title }
    var title: String { (subject ?? "").isEmpty ? "(no subject)" : subject ?? "" }
    var sender: String? { [fromName, fromEmail].compactMap { $0 }.first { !$0.isEmpty } }
}

/// The client an email is probably for, and why (SDC-255): "Biz lists dana@example.com for Harbor & Pine Co.".
nonisolated struct EmailClientChoice: Decodable, Hashable, Identifiable, Sendable {
    var slug: String
    var name: String
    var color: String?
    var reason: String
    var id: String { slug }
}

/// What a task made from a conversation starts with (`GET /email/:account/:thread/task`): its title and description, and the client it is likely for.
nonisolated struct EmailTaskDraft: Decodable, Identifiable, Sendable {
    var title: String
    var body: String
    var client: EmailClientChoice?
    var alternatives: [EmailClientChoice]
    let id = UUID()

    private enum CodingKeys: String, CodingKey { case title, body, client, alternatives }
}

nonisolated struct EmailRecipients: Decodable, Sendable {
    var to: [EmailAddress]
    var cc: [EmailAddress]
}

/// A file attached to a message, by name: pm never fetches it.
nonisolated struct EmailAttachment: Decodable, Hashable, Sendable {
    var filename: String
    var size: Int?
}

nonisolated struct EmailMessage: Decodable, Identifiable, Sendable {
    var id: String
    var fromName: String
    var fromEmail: String?
    var to: [EmailAddress]?
    var cc: [EmailAddress]?
    var at: String?
    var sentAt: String?
    /// Written by you.
    var sent: Bool
    var text: String
    /// The files attached to it (SDC-336), and where opening one goes: the message, in the app chosen for the account (`opens_in`).
    var attachments: [EmailAttachment]?
    var url: String?
    var opensIn: String?
    var link: URL? { url.flatMap(URL.init(string:)) }
    var opensAt: String { GoogleAccountUse.emailClients.first { $0.value == opensIn }?.title ?? GoogleAccountUse.emailClients[0].title }
    var times: EmailTimes { EmailTimes(sentAt: sentAt, at: at) }
    var whenText: String? {
        at.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
    }
}

nonisolated private struct EmailReplyBody: Encodable, Sendable {
    var body: String
    var all: Bool
    var archive: Bool
}

nonisolated private struct EmailSnoozeBody: Encodable, Sendable {
    /// The day it comes back on; absent wakes it now.
    var until: String?
    /// The moment it comes back, for a snooze to a time of day.
    var at: String?
}

nonisolated private struct EmailTaskBody: Encodable, Sendable {
    var taskId: Int
}

nonisolated private struct EmailSent: Decodable, Sendable {
    var sentTo: [String]
    var warning: String?
}

extension AppSession {
    func emailThread(_ email: Email) async throws -> EmailThread {
        try await get("/email/\(email.accountId)/\(email.id)")
    }

    /// What a task made from this conversation starts with, and the client it is probably for.
    func emailTaskDraft(_ email: Email) async throws -> EmailTaskDraft {
        try await get("/email/\(email.accountId)/\(email.id)/task")
    }

    /// Connects the conversation to a task (one made from it, or one that was already there).
    @discardableResult func linkEmail(_ email: Email, task: Int, quietly: Bool = false) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send("POST", "/email/\(email.accountId)/\(email.id)/tasks", body: EmailTaskBody(taskId: task))
            if !quietly { show(.success, "Connected to the task") }
            didChangeData()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    @discardableResult func unlinkEmail(_ email: Email, task: Int) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send("DELETE", "/email/\(email.accountId)/\(email.id)/tasks/\(task)")
            didChangeData()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Out of the inbox at Gmail (it stays in All Mail); the row leaves Needs Me.
    @discardableResult func archive(_ email: Email) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send("POST", "/email/\(email.accountId)/\(email.id)/archive")
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Delete: into Gmail's Trash (it empties after 30 days; pm never deletes mail for good); the row leaves Needs Me.
    @discardableResult func trash(_ email: Email) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send("POST", "/email/\(email.accountId)/\(email.id)/trash")
            show(.success, "Moved to Trash")
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Sets the conversation aside until `day`, or the moment `at` on it (nil wakes it now), the row leaving Needs Me. Only in pm: Gmail's snooze is not in its API, so it stays in your
    /// Gmail inbox (SDC-255).
    @discardableResult func snooze(_ email: Email, until day: String?, at moment: String? = nil) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send("POST", "/email/\(email.accountId)/\(email.id)/snooze", body: EmailSnoozeBody(until: day, at: moment))
            if let day { show(.success, "Snoozed until \(SnoozeChoice.text(day: day, moment: moment)). Only in pm: it stays in your Gmail inbox.") } else { show(.success, "Woken: back on Needs Me") }
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Sends a reply in the same conversation, and archives it after unless told not to.
    @discardableResult func reply(to email: Email, body: String, all: Bool, archive: Bool) async -> Bool {
        do {
            let sent: EmailSent = try await client().send("POST", "/email/\(email.accountId)/\(email.id)/reply", body: EmailReplyBody(body: body, all: all, archive: archive))
            show(.success, sent.warning ?? "Reply sent to \(sent.sentTo.joined(separator: ", "))")
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Switches one Google account's calendars or email on or off, for you alone. Email is what Needs Me's filter lists; calendars are what planning reads.
    func setGoogleUse(_ account: GoogleAccountUse, calendar: Bool? = nil, email: Bool? = nil, emailClient: String? = nil) async {
        do {
            let body = GoogleUseBody(googleAccounts: ["\(account.accountId)": GoogleUseChange(calendar: calendar, email: email, emailClient: emailClient)])
            let saved: TaskPreviewPreferences = try await client().send("PATCH", "/preferences", body: body)
            if let list = saved.googleAccounts { googleAccounts = list }
            didChangeData()
            await loadOverview()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}

/// One of your Google accounts and what you use it for: `calendar` (planning reads its calendars) and `email` (Needs Me lists its inbox).
/// Each person chooses for themselves, so two accounts can be read for email while one is used for calendars.
nonisolated struct GoogleAccountUse: Decodable, Hashable, Identifiable, Sendable {
    var accountId: Int
    var login: String
    var name: String?
    var disabled: Bool?
    var calendar: Bool
    var email: Bool
    /// Where its email links open: "web", "apple_mail" or "mimestream".
    var emailClient: String?
    var id: Int { accountId }

    static let emailClients = [(value: "web", title: "Gmail on the web", icon: "AppGmail"), (value: "apple_mail", title: "Mail", icon: "AppMail"), (value: "mimestream", title: "Mimestream", icon: "AppMimestream")]
}

nonisolated struct GoogleUseChange: Encodable, Sendable {
    var calendar: Bool?
    var email: Bool?
    var emailClient: String?
}

nonisolated struct GoogleUseBody: Encodable, Sendable {
    var googleAccounts: [String: GoogleUseChange]
}
