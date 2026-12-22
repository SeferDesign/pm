import Foundation

/// A keyboard shortcut the Mac listens for from any app: a key and the modifiers held with it. Kept free of AppKit and Carbon so it
/// can be stored, shown and tested anywhere; `HotKey` turns it into what the system wants.
nonisolated struct KeyShortcut: Codable, Equatable, Hashable, Sendable {
    struct Modifiers: OptionSet, Codable, Hashable, Sendable {
        let rawValue: Int
        static let control = Modifiers(rawValue: 1)
        static let option = Modifiers(rawValue: 2)
        static let shift = Modifiers(rawValue: 4)
        static let command = Modifiers(rawValue: 8)
    }

    /// The hardware key code (kVK_*), so the shortcut means the same key on any keyboard layout.
    var keyCode: Int
    var modifiers: Modifiers
    /// What to print for the key when it has no name of its own: "N", "7", ";".
    var label: String

    static let launcher = KeyShortcut(keyCode: 49, modifiers: [.control, .option], label: "Space")
    static let newTask = KeyShortcut(keyCode: 45, modifiers: [.control, .option], label: "N")
    static let decide = KeyShortcut(keyCode: 2, modifiers: [.control, .option], label: "D")
    /// New task from inside pm (a menu shortcut, not a global one).
    static let newTaskInApp = KeyShortcut(keyCode: 45, modifiers: [.command], label: "N")
    static let launcherInApp = KeyShortcut(keyCode: 40, modifiers: [.command], label: "K")
    static let syncInApp = KeyShortcut(keyCode: 15, modifiers: [.command], label: "R")
    /// New recording (Call Transcription, Mac) from inside pm.
    static let recordInApp = KeyShortcut(keyCode: 45, modifiers: [.command, .shift], label: "N")

    private static let names: [Int: String] = [
        49: "Space", 36: "↩", 76: "↩", 48: "⇥", 51: "⌫", 117: "⌦", 53: "⎋",
        123: "←", 124: "→", 125: "↓", 126: "↑", 115: "↖", 119: "↘", 116: "⇞", 121: "⇟",
        122: "F1", 120: "F2", 99: "F3", 118: "F4", 96: "F5", 97: "F6", 98: "F7", 100: "F8", 101: "F9", 109: "F10", 103: "F11", 111: "F12"
    ]

    /// "⌃⌥Space": the modifiers in the order macOS prints them, then the key.
    var display: String {
        var text = ""
        if modifiers.contains(.control) { text += "⌃" }
        if modifiers.contains(.option) { text += "⌥" }
        if modifiers.contains(.shift) { text += "⇧" }
        if modifiers.contains(.command) { text += "⌘" }
        return text + (Self.names[keyCode] ?? label.uppercased())
    }

    /// A shortcut that works from any app has to be held with Control, Option or Command: Shift alone (or nothing) would fire while
    /// typing.
    var isUsable: Bool {
        !modifiers.isDisjoint(with: [.control, .option, .command]) && keyCode != 53
    }

    /// The same shortcut as a menu item's key, when it is one a menu can show: a space, a letter or a digit.
    var menuKey: Character? {
        if keyCode == 49 { return " " }
        guard label.count == 1, let character = label.lowercased().first, character.isLetter || character.isNumber else { return nil }
        return character
    }
}
