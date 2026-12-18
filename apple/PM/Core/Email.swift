import Foundation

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

    /// Unique across accounts.
    var key: String { "\(accountId):\(id)" }

    /// "Dana Lee · 25 minutes ago".
    var summary: String { [fromName, whenText].compactMap { $0 }.joined(separator: " · ") }
    /// "25 minutes ago".
    var whenText: String? {
        at.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
    }
}

/// A conversation opened (`GET /email/:account/:thread`): its messages as plain text, oldest first. Nothing from an email is shown as HTML.
nonisolated struct EmailThread: Decodable, Sendable {
    var thread: [EmailMessage]
}

nonisolated struct EmailMessage: Decodable, Identifiable, Sendable {
    var id: String
    var fromName: String
    var at: String?
    /// Written by you.
    var sent: Bool
    var text: String
    var whenText: String? {
        at.flatMap(ISO8601DateFormatter.moment).map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) }
    }
}

nonisolated private struct EmailReplyBody: Encodable, Sendable {
    var body: String
    var all: Bool
    var archive: Bool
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

    /// Switches one Google account's calendars or email on or off, for you alone. Email is what Needs Me's filter lists; calendars are what planning reads.
    func setGoogleUse(_ account: GoogleAccountUse, calendar: Bool? = nil, email: Bool? = nil) async {
        do {
            let body = GoogleUseBody(googleAccounts: ["\(account.accountId)": GoogleUseChange(calendar: calendar, email: email)])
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
    var id: Int { accountId }
}

nonisolated struct GoogleUseChange: Encodable, Sendable {
    var calendar: Bool?
    var email: Bool?
}

nonisolated struct GoogleUseBody: Encodable, Sendable {
    var googleAccounts: [String: GoogleUseChange]
}
