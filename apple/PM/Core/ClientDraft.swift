import Foundation

/// The colors offered for a client, and reading one typed or pasted by hand. The same palette as the web app's (web/lib/colors.js).
nonisolated enum HexColor {
    struct Swatch: Hashable, Sendable {
        var name: String
        var value: String
    }

    static let palette: [Swatch] = [
        .init(name: "Red", value: "#ef4444"), .init(name: "Orange", value: "#f97316"), .init(name: "Amber", value: "#f59e0b"), .init(name: "Yellow", value: "#eab308"),
        .init(name: "Lime", value: "#84cc16"), .init(name: "Green", value: "#22c55e"), .init(name: "Teal", value: "#14b8a6"), .init(name: "Cyan", value: "#06b6d4"),
        .init(name: "Sky", value: "#0ea5e9"), .init(name: "Blue", value: "#3b82f6"), .init(name: "Indigo", value: "#6366f1"), .init(name: "Violet", value: "#8b5cf6"),
        .init(name: "Purple", value: "#a855f7"), .init(name: "Pink", value: "#ec4899"), .init(name: "Rose", value: "#f43f5e"), .init(name: "Slate", value: "#64748b")
    ]

    /// "#3a7bd5" from "3A7BD5", "#3a7bd5" or "#37d" (any case); nil when it is not a color. The API takes six digits with a #.
    static func normalize(_ text: String?) -> String? {
        var digits = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if digits.hasPrefix("#") { digits.removeFirst() }
        guard digits.count == 3 || digits.count == 6, digits.allSatisfy(\.isHexDigit) else { return nil }
        if digits.count == 3 { digits = digits.map { "\($0)\($0)" }.joined() }
        return "#" + digits.lowercased()
    }

    /// "#rrggbb" from red, green and blue between 0 and 1.
    static func hex(red: Double, green: Double, blue: Double) -> String {
        func part(_ value: Double) -> String { String(format: "%02x", Int((min(max(value, 0), 1) * 255).rounded())) }
        return "#" + part(red) + part(green) + part(blue)
    }
}

/// A client as the edit form has it: its name, color and the weekdays its work is planned on. A blank color is sent as "", which clears it
/// on the server.
nonisolated struct ClientDraft: Equatable, Sendable {
    /// Monday first, as the planner lays out a week; the numbers are the API's weekdays (0 is Sunday).
    static let weekdays: [(day: Int, short: String, name: String)] = [(1, "Mon", "Monday"), (2, "Tue", "Tuesday"), (3, "Wed", "Wednesday"), (4, "Thu", "Thursday"), (5, "Fri", "Friday"), (6, "Sat", "Saturday"), (0, "Sun", "Sunday")]

    static let statuses = ["active", "paused", "done"]

    var name = ""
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
        return !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (hours.isEmpty || retainerHoursValue != nil)
    }

    /// The body for POST /clients and PATCH /clients/:slug.
    func body() -> [String: JSONValue] {
        let days: [JSONValue] = rhythm.keys.sorted().map { day in
            rhythm[day, default: ""].isEmpty ? .object(["day": .int(day)]) : .object(["day": .int(day), "part": .string(rhythm[day, default: ""])])
        }
        return ["name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)), "status": .string(status), "color": .string(HexColor.normalize(color) ?? ""), "rhythm": days.isEmpty ? .null : .array(days),
                "retainer_hours": retainerHoursValue.map { .double($0) } ?? .null, "retainer_period": .string(retainerPeriod)]
    }
}

extension String {
    /// The text, or nil when it is empty.
    nonisolated var nilIfEmpty: String? { isEmpty ? nil : self }
}
