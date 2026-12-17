#if os(macOS)
import Foundation
import FoundationModels

// Suggesting a recording for a meeting on your calendar. The API reads the calendars (GET /calendar/meetings: the events with a
// video call, with their guests and text); this file works out which are due, and which client or project each is probably for.
// The place is matched by name first (the title, the invitation's text and the guests' email domains); when that finds nothing
// clear, the model that comes with Apple Intelligence is asked, on this Mac, from the same facts. Nothing leaves the Mac for it.

/// One entry of GET /calendar/meetings.
nonisolated struct CalendarMeeting: Codable, Hashable, Identifiable, Sendable {
    nonisolated struct Guest: Codable, Hashable, Sendable {
        var email: String
        var name: String?
    }

    /// Names the event (and its start), the same across reads.
    var key: String
    var title: String
    var start: String
    var end: String
    var videoUrl: String
    /// "Google Meet", "Zoom", …
    var provider: String
    var attendees: [Guest] = []
    var description: String?
    var calendar: String?

    var id: String { key }
    var startDate: Date? { ISO8601DateFormatter.moment(start) }
    var endDate: Date? { ISO8601DateFormatter.moment(end) }
}

nonisolated struct CalendarMeetings: Decodable, Sendable {
    var meetings: [CalendarMeeting]
}

/// Which meetings to suggest recording, and when.
nonisolated enum MeetingTiming {
    /// How long after its start a meeting is still worth suggesting (the app may only have just opened, or you were busy).
    static let grace: TimeInterval = 10 * 60

    /// The meetings to suggest now: starting within `lead` seconds or begun at most `grace` ago, not over, not already handled.
    /// Soonest first.
    static func due(_ meetings: [CalendarMeeting], now: Date, lead: TimeInterval, handled: Set<String>) -> [CalendarMeeting] {
        meetings
            .filter { meeting in
                guard !handled.contains(meeting.key), let start = meeting.startDate else { return false }
                if let end = meeting.endDate, end <= now { return false }
                let until = start.timeIntervalSince(now)
                return until <= lead && until >= -grace
            }
            .sorted { ($0.startDate ?? .distantFuture) < ($1.startDate ?? .distantFuture) }
    }

    /// "Starts in 2 min", "Starts now", "Started 3 min ago".
    static func phrase(_ meeting: CalendarMeeting, now: Date) -> String {
        guard let start = meeting.startDate else { return "Starting soon" }
        let seconds = start.timeIntervalSince(now)
        if seconds > 60 { return "Starts in \(Int((seconds / 60).rounded(.up))) min" }
        if seconds > -60 { return "Starts now" }
        return "Started \(Int((-seconds / 60).rounded())) min ago"
    }
}

/// Where a meeting's note probably goes, and why.
nonisolated struct MeetingPlace: Equatable, Sendable {
    var client: String?
    var project: Int?
    var reason: String
}

/// Matches a meeting to a client or project by name: the title counts most, then the invitation's text, then the guests' email
/// domains (dana@acme.example is probably Acme). It says nothing when two clients are as likely as each other.
nonisolated enum MeetingMatcher {
    /// Email providers that say nothing about who the guest works for.
    private static let personalDomains: Set<String> = ["gmail", "googlemail", "outlook", "hotmail", "live", "msn", "yahoo", "icloud", "me", "mac", "aol", "proton", "protonmail", "fastmail", "hey", "zoho"]

    /// Lowercase words only, padded with spaces so a whole phrase can be found with `contains`.
    static func words(_ text: String) -> String {
        let folded = text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
        let spaced = folded.map { $0.isLetter || $0.isNumber ? $0 : " " }
        return " " + String(spaced).split(separator: " ").joined(separator: " ") + " "
    }

    /// Whether the phrase (at least `minimum` letters, so "Apps" is a name but "me" is not) appears whole in the words.
    private static func has(_ haystack: String, _ phrase: String, minimum: Int) -> Bool {
        let wanted = words(phrase)
        return wanted.count - 2 >= minimum && haystack.contains(wanted)
    }

    private struct Score {
        var points = 0
        var reason: String?
        mutating func add(_ more: Int, _ why: @autoclosure () -> String) {
            if more > points { reason = why() }
            points = max(points, more)
        }
    }

    /// The best of the title (6) and the invitation's text (3) for any of the names.
    private static func score(_ names: [String], title: String, text: String, minimum: Int) -> Score {
        var score = Score()
        for name in names {
            if has(title, name, minimum: minimum) { score.add(6, "“\(name)” is in the title") }
            else if has(text, name, minimum: minimum) { score.add(3, "the invitation mentions “\(name)”") }
        }
        return score
    }

    /// What a guest's address says about the client: its domain (acme in dana@acme.example) is the client's name or slug.
    private static func domainScore(_ client: Client, guests: [CalendarMeeting.Guest]) -> Score {
        var score = Score()
        let squash = { (text: String) in String(words(text).filter { $0 != " " }) }
        let names = Set([squash(client.name), squash(client.slug), squash(String(client.name.split(separator: " ").first ?? ""))].filter { $0.count >= 4 })
        for guest in guests {
            guard let domain = guest.email.split(separator: "@").last?.lowercased() else { continue }
            let labels = domain.split(separator: ".").dropLast().map(String.init)
            if labels.contains(where: { !personalDomains.contains($0) && names.contains($0) }) {
                score.add(5, "a guest's email is at \(domain)")
            }
        }
        return score
    }

    static func place(for meeting: CalendarMeeting, clients: [Client], projects: [Project]) -> MeetingPlace? {
        let title = words(meeting.title)
        let text = words(meeting.description ?? "")
        let live = clients.filter { ($0.status ?? "active") != "done" }
        var best: [(client: Client, total: Int, project: Project?, reason: String)] = []
        for client in live {
            var own = score([client.name, client.slug.replacingOccurrences(of: "-", with: " ")], title: title, text: text, minimum: 3)
            let byDomain = domainScore(client, guests: meeting.attendees)
            if byDomain.points > own.points { own = byDomain }
            // A project counts when it is named in the title and no other of the client's is named as well.
            let named = projects.filter { $0.clientSlug == client.slug }
                .map { ($0, score([$0.name], title: title, text: text, minimum: 4)) }
                .filter { $0.1.points >= 5 }
                .sorted { $0.1.points > $1.1.points }
            let pick = named.first.flatMap { first in named.count < 2 || named[1].1.points < first.1.points ? first : nil }
            let total = own.points + (pick?.1.points ?? 0)
            guard total >= 5 else { continue }
            best.append((client, total, pick?.0, [own.reason, pick?.1.reason].compactMap { $0 }.joined(separator: "; ")))
        }
        best.sort { $0.total > $1.total }
        guard let top = best.first, best.count < 2 || best[1].total < top.total else { return nil }
        let reason = top.reason.prefix(1).uppercased() + top.reason.dropFirst()
        return MeetingPlace(client: top.client.slug, project: top.project?.id, reason: reason)
    }
}

// MARK: The model on this Mac

@Generable
nonisolated struct MeetingPlaceAnswer: Sendable {
    @Guide(description: "The slug of the client this meeting is for, copied exactly from the list, or an empty string when none clearly fits.")
    var client: String
    @Guide(description: "The id of one of that client's listed projects, or 0 when none clearly fits.")
    var project: Int
    @Guide(description: "Why, in a dozen words or fewer.")
    var reason: String
}

nonisolated enum MeetingPlaceModel {
    static var isAvailable: Bool { SystemLanguageModel.default.isAvailable }

    static let instructions = """
        You help file a meeting recording under the right client and project of a freelancer. You are given the meeting's title, \
        its invitation and its guests, then the clients and projects there are. Answer with a client (and a project of it) only when \
        the meeting is clearly about it; otherwise leave the client empty and the project 0. Never invent a slug or an id.
        """

    static func prompt(for meeting: CalendarMeeting, clients: [Client], projects: [Project]) -> String {
        var lines = ["Meeting: \(meeting.title)"]
        if !meeting.attendees.isEmpty {
            lines.append("Guests: " + meeting.attendees.prefix(10).map { guest in guest.name.map { "\($0) <\(guest.email)>" } ?? guest.email }.joined(separator: ", "))
        }
        if let text = meeting.description, !text.isEmpty { lines.append("Invitation: \(text.prefix(500))") }
        lines.append("")
        lines.append("Clients (slug: name):")
        for client in clients.filter({ ($0.status ?? "active") != "done" }).prefix(60) {
            lines.append("- \(client.slug): \(client.name)")
            for project in projects.filter({ $0.clientSlug == client.slug }).prefix(8) {
                let about = project.description.map { " (\($0.prefix(80)))" } ?? ""
                lines.append("    project \(project.id): \(project.name)\(about)")
            }
        }
        return lines.joined(separator: "\n")
    }

    /// Asks the model; nil when it is unavailable, too slow, too big a question, or has no clear answer. Its answer is checked
    /// against the real clients and projects, so an invented slug or id is dropped.
    static func place(for meeting: CalendarMeeting, clients: [Client], projects: [Project], timeout: TimeInterval = 20) async -> MeetingPlace? {
        guard isAvailable else { return nil }
        let prompt = prompt(for: meeting, clients: clients, projects: projects)
        let answer: MeetingPlaceAnswer? = await withTaskGroup(of: MeetingPlaceAnswer?.self) { group in
            group.addTask {
                let model = SystemLanguageModel.default
                let instructions = Instructions(Self.instructions)
                guard let used = try? await model.tokenCount(for: instructions) + model.tokenCount(for: Prompt(prompt)), used + 300 < model.contextSize else { return nil }
                let session = LanguageModelSession(model: model, instructions: instructions)
                return try? await session.respond(to: prompt, generating: MeetingPlaceAnswer.self, options: GenerationOptions(temperature: 0.1)).content
            }
            group.addTask {
                try? await Task.sleep(for: .seconds(timeout))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        guard let answer else { return nil }
        return checked(answer, clients: clients, projects: projects)
    }

    static func checked(_ answer: MeetingPlaceAnswer, clients: [Client], projects: [Project]) -> MeetingPlace? {
        let reason = answer.reason.trimmingCharacters(in: .whitespacesAndNewlines)
        if let project = projects.first(where: { $0.id == answer.project }), let slug = project.clientSlug,
           clients.contains(where: { $0.slug == slug && ($0.status ?? "active") != "done" }), answer.client.isEmpty || answer.client == slug {
            return MeetingPlace(client: slug, project: project.id, reason: reason)
        }
        if clients.contains(where: { $0.slug == answer.client && ($0.status ?? "active") != "done" }) {
            return MeetingPlace(client: answer.client, project: nil, reason: reason)
        }
        return nil
    }
}
#endif
