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

    var times: EmailTimes { EmailTimes(sentAt: sentAt, at: at) }

    /// Unique across accounts.
    var key: String { "\(accountId):\(id)" }

    /// "Dana Lee · 25 minutes ago · 3 messages".
    var summary: String {
        [woke == true ? "Snooze ended" : nil, fromName, whenText, (messages ?? 0) > 1 ? "\(messages ?? 0) messages" : nil].compactMap { $0 }.joined(separator: " · ")
    }
    /// "25 minutes ago".
    var whenText: String? {
        at.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
    }
}

/// A conversation opened (`GET /email/:account/:thread`): its messages as plain text, oldest first. Nothing from an email is shown as HTML.
nonisolated struct EmailThread: Decodable, Sendable {
    var thread: [EmailMessage]
    /// The Google account it is in (your address).
    var account: String?
    /// Who a reply goes to, and who a reply to all adds (SDC-255).
    var reply: EmailRecipients?
    var replyAll: EmailRecipients?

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

nonisolated struct EmailRecipients: Decodable, Sendable {
    var to: [EmailAddress]
    var cc: [EmailAddress]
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
}

nonisolated private struct EmailSent: Decodable, Sendable {
    var sentTo: [String]
}

extension AppSession {
    func emailThread(_ email: Email) async throws -> EmailThread {
        try await get("/email/\(email.accountId)/\(email.id)")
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

    /// Sets the conversation aside until `day` (nil wakes it now), the row leaving Needs Me. Only in pm: Gmail's snooze is not in its API, so it stays in your
    /// Gmail inbox (SDC-255).
    @discardableResult func snooze(_ email: Email, until day: String?) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send("POST", "/email/\(email.accountId)/\(email.id)/snooze", body: EmailSnoozeBody(until: day))
            if let day { show(.success, "Snoozed until \(Day.short(day)). Only in pm: it stays in your Gmail inbox.") } else { show(.success, "Woken: back on Needs Me") }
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
            show(.success, "Reply sent to \(sent.sentTo.joined(separator: ", "))")
            didChangeData()
            await loadOverview()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Needs Me's "Include email": your Gmail inbox joins the list. Yours alone, and off until you turn it on.
    func setIncludeEmail(_ on: Bool) async {
        do {
            let saved: TaskPreviewPreferences = try await client().send("PATCH", "/preferences", body: ["include_email": on])
            includeEmail = saved.includeEmail ?? on
            didChangeData()
            await loadOverview()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}
