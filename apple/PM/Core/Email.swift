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
