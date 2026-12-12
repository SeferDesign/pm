import Foundation

/// A piece of work the server would push to another day to relieve an overbooked one.
nonisolated struct CapacityMove: Decodable, Hashable, Sendable {
    var taskId: Int
    var title: String
    var minutes: Int
    var from: String?
    var to: String
}

/// A day or week with more planned in it than the working day holds, as `GET /capacity` says it: the sentence to show, what would
/// move to fix it and how much it is over. The server does the sums, so every client agrees.
nonisolated struct CapacityWarning: Decodable, Hashable, Identifiable, Sendable {
    /// `day` or `week`.
    var kind: String
    /// The day it is about (the Monday, for a week).
    var day: String
    var weekStart: String
    var message: String
    var suggestion: String
    var plannedMinutes: Int
    var capacityMinutes: Int
    var overMinutes: Int
    var dueThatWeek: Int
    var moves: [CapacityMove]

    var id: String { "\(kind)-\(day)" }
    var canMove: Bool { !moves.isEmpty }
    /// The button's words: "Push 2 tasks (3h) to Friday".
    var action: String { suggestion.hasSuffix(".") ? String(suggestion.dropLast()) : suggestion }
}

nonisolated struct CapacityReport: Decodable, Sendable {
    var today: String
    var from: String
    var to: String
    var warnings: [CapacityWarning]
}

nonisolated struct CapacityRelieved: Decodable, Sendable {
    var moved: [CapacityMove]
    var message: String
}

nonisolated struct CapacityRelieveBody: Encodable, Sendable {
    var day: String?
    var week: String?
    init(_ warning: CapacityWarning) {
        if warning.kind == "week" { week = warning.day } else { day = warning.day }
    }
}

extension AppSession {
    /// The overbooked days and weeks between two days; none when the server does not know the question (an older one).
    func capacityWarnings(from: String, to: String) async -> [CapacityWarning] {
        ((try? await get("/capacity", query: ["from": from, "to": to]) as CapacityReport)?.warnings) ?? []
    }

    /// Pushes the lowest-ranked work off an overbooked day or week to the next day with room, and says what moved.
    func relieve(_ warning: CapacityWarning) async {
        do {
            let result: CapacityRelieved = try await client().send("POST", "/capacity/relieve", body: CapacityRelieveBody(warning))
            show(.success, result.message)
            didChangeData()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}
