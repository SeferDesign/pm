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

/// A client as the edit form has it: its name and color. A blank color is sent as "", which clears it on the server.
nonisolated struct ClientDraft: Equatable, Sendable {
    var name = ""
    /// "#rrggbb", or "" for none.
    var color = ""

    init(_ client: Client) {
        name = client.name
        color = HexColor.normalize(client.color) ?? ""
    }

    func isValid() -> Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// The body for PATCH /clients/:slug.
    func body() -> [String: JSONValue] {
        ["name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)), "color": .string(HexColor.normalize(color) ?? "")]
    }
}
