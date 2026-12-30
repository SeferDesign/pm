import Foundation
import SeferUI

/// A client as the edit form has it: its name, color and the weekdays its work is planned on. A blank color is sent as "", which clears it
/// on the server.
nonisolated struct ClientDraft: Equatable, Sendable {
    /// Monday first, as the planner lays out a week; the numbers are the API's weekdays (0 is Sunday).
    static let weekdays: [(day: Int, short: String, name: String)] = [(1, "Mon", "Monday"), (2, "Tue", "Tuesday"), (3, "Wed", "Wednesday"), (4, "Thu", "Thursday"), (5, "Fri", "Friday"), (6, "Sat", "Saturday"), (0, "Sun", "Sunday")]

    static let statuses = ["active", "paused", "done"]

    var name = ""
    /// Two or three letters or digits; "" has the server choose one from the name.
    var abbreviation = ""
    /// active, paused or done. Only the Clients page's default list and what is hidden everywhere (done) depend on it.
    var status = "active"
    /// "#rrggbb", or "" for none.
    var color = ""
    /// The weekdays its work is planned on, each for the whole day ("") or only the "morning" or "afternoon". Empty: any day.
    var rhythm: [Int: String] = [:]
    /// The retainer's hours as typed ("" for none) and its period: weekly, monthly or quarterly.
    var retainerHours = ""
    var retainerPeriod = "monthly"

    /// A new client: no color, any day, no retainer.
    init() {}

    init(_ client: Client) {
        retainerHours = client.retainerHours.map { $0.rounded() == $0 ? String(Int($0)) : String($0) } ?? ""
        retainerPeriod = client.retainerPeriod ?? "monthly"

        name = client.name
        abbreviation = client.abbreviation ?? ""
        status = client.status ?? "active"
        color = HexColor.normalize(client.color) ?? ""
        rhythm = Dictionary(uniqueKeysWithValues: (client.rhythm ?? []).map { ($0.day, $0.part ?? "") })
    }

    /// The rhythm in words, as the server says it: "Tuesdays and Thursday mornings".
    static func describe(_ rhythm: [RhythmDay]?) -> String {
        let names = weekdays.reduce(into: [Int: String]()) { $0[$1.day] = $1.name }
        let phrases: [String] = (rhythm ?? []).sorted { $0.day < $1.day }.compactMap { item in
            guard let name = names[item.day] else { return nil }
            return item.part.map { "\(name) \($0)s" } ?? "\(name)s"
        }
        guard let last = phrases.last else { return "" }
        return phrases.count > 1 ? phrases.dropLast().joined(separator: ", ") + " and " + last : last
    }

    /// The retainer hours typed, or nil when the box is empty or not a positive number.
    var retainerHoursValue: Double? {
        let text = retainerHours.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        guard let hours = Double(text), hours > 0 else { return nil }
        return hours
    }

    func isValid() -> Bool {
        let hours = retainerHours.trimmingCharacters(in: .whitespaces)
        return !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (abbreviation.isEmpty || abbreviation.wholeMatch(of: /[A-Za-z0-9]{2,3}/) != nil) && (hours.isEmpty || retainerHoursValue != nil)
    }

    /// The body for POST /clients and PATCH /clients/:slug.
    func body() -> [String: JSONValue] {
        let days: [JSONValue] = rhythm.keys.sorted().map { day in
            rhythm[day, default: ""].isEmpty ? .object(["day": .int(day)]) : .object(["day": .int(day), "part": .string(rhythm[day, default: ""])])
        }
        return ["name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)), "abbreviation": .string(abbreviation.uppercased()), "status": .string(status), "color": .string(HexColor.normalize(color) ?? ""), "rhythm": days.isEmpty ? .null : .array(days),
                "retainer_hours": retainerHoursValue.map { .double($0) } ?? .null, "retainer_period": .string(retainerPeriod)]
    }
}

extension String {
    /// The text, or nil when it is empty.
    nonisolated var nilIfEmpty: String? { isEmpty ? nil : self }
}

extension ClientDraft {
    /// The client that already has this name (or the slug it would get).
    func existing(in clients: [Client]) -> Client? {
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !typed.isEmpty else { return nil }
        let slug = typed.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).joined(separator: "-")
        return clients.first { $0.name.lowercased() == typed || $0.slug == slug }
    }
}
