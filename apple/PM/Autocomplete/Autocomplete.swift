import Foundation
import Observation

// Autocomplete in a text field or editor: a trigger character, what is typed after it, and a list to pick from.
// Nothing here knows about pm (its lists are `AutocompleteSource`s), so this folder can move to a package as it is.

/// A character that opens a list, and where in the text it may.
nonisolated struct AutocompleteTrigger: Equatable, Sendable {
    enum Place: Sendable {
        /// At the start of the text or of a word.
        case wordStart
        /// Only as the first character.
        case textStart
        /// Only on a line with nothing else on it.
        case emptyLine
    }

    var character: Character
    var place: Place = .wordStart
    /// Whether what is looked for may have spaces in it.
    var spaces = true
    var limit = 40
}

/// What is being typed after a trigger.
nonisolated struct AutocompleteToken: Equatable, Sendable {
    var trigger: AutocompleteTrigger
    /// From the trigger to the cursor, in UTF-16 units (as the text views count).
    var range: NSRange
    var query: String

    static func at(_ caret: Int, in text: String, triggers: [AutocompleteTrigger]) -> AutocompleteToken? {
        let all = text as NSString
        guard caret > 0, caret <= all.length else { return nil }
        let line = all.lineRange(for: NSRange(location: caret, length: 0))
        let longest = triggers.map(\.limit).max() ?? 0
        for index in stride(from: caret - 1, through: max(line.location, caret - 1 - longest), by: -1) where index >= line.location {
            guard let scalar = UnicodeScalar(all.character(at: index)), let trigger = triggers.first(where: { $0.character == Character(scalar) }) else { continue }
            let before = all.substring(with: NSRange(location: line.location, length: index - line.location))
            switch trigger.place {
            case .textStart: guard index == 0 else { continue }
            case .wordStart: guard before.last.map({ $0.isWhitespace || $0 == "(" }) ?? true else { continue }
            case .emptyLine:
                let after = all.substring(with: NSRange(location: caret, length: NSMaxRange(line) - caret))
                guard before.allSatisfy(\.isWhitespace), after.allSatisfy(\.isWhitespace) else { continue }
            }
            let query = all.substring(with: NSRange(location: index + 1, length: caret - index - 1))
            guard query.utf16.count <= trigger.limit, query.first?.isWhitespace != true, query.first != trigger.character, !query.hasSuffix("  "),
                  trigger.spaces || !query.contains(where: { $0.isWhitespace || $0 == trigger.character }) else { continue }
            return AutocompleteToken(trigger: trigger, range: NSRange(location: index, length: caret - index), query: query)
        }
        return nil
    }
}

/// A line of the list, and what choosing it does.
struct AutocompleteItem: Identifiable {
    var id: String
    var title: String
    var subtitle: String = ""
    var detail: String?
    var icon: String
    /// Takes the place of the trigger and what was typed after it.
    var insert = ""
    /// Where the cursor goes in `insert`, in UTF-16 units; nil is its end.
    var cursor: Int?
    /// ↩ is the field's own: what is typed already says this in full.
    var leavesReturn = false
    /// Done once the text is in.
    var run: (@MainActor () -> Void)?
}

/// One list: which characters open it and what it holds.
@MainActor
protocol AutocompleteSource: AnyObject {
    var triggers: [AutocompleteTrigger] { get }
    /// What there is to offer from what is already held.
    func items(for token: AutocompleteToken) -> [AutocompleteItem]
    /// Reads more for it (a server search); `items` is asked again afterwards.
    func load(_ token: AutocompleteToken) async
}

extension AutocompleteSource {
    func load(_ token: AutocompleteToken) async {}
}

/// The state of the list for one field: tell it the text and the cursor; it says what to show and what a choice puts in.
@MainActor @Observable
final class Autocomplete {
    @ObservationIgnored var sources: [any AutocompleteSource]
    private(set) var token: AutocompleteToken?
    private(set) var items: [AutocompleteItem] = []
    var highlighted = 0
    /// For a list drawn outside SwiftUI: called when what it shows changes.
    @ObservationIgnored var changed: (() -> Void)?
    /// The trigger Esc closed the list for: it stays closed while that character is there.
    @ObservationIgnored private var dismissed: (at: Int, character: Character)?
    @ObservationIgnored private var loading: Task<Void, Never>?

    init(_ sources: [any AutocompleteSource] = []) { self.sources = sources }

    var isOpen: Bool { !items.isEmpty }
    var selected: Int { min(highlighted, max(items.count - 1, 0)) }
    var current: AutocompleteItem? { isOpen ? items[selected] : nil }

    func update(text: String, caret: Int) {
        let found = AutocompleteToken.at(caret, in: text, triggers: sources.flatMap(\.triggers))
        if let gone = dismissed {
            let all = text as NSString
            if gone.at >= all.length || all.substring(with: NSRange(location: gone.at, length: 1)) != String(gone.character) { dismissed = nil }
        }
        guard let found, found.range.location != dismissed?.at, let source = sources.first(where: { $0.triggers.contains(found.trigger) }) else { return close() }
        guard found != token else { return }
        if found.query != token?.query || found.range.location != token?.range.location { highlighted = 0 }
        token = found
        show(source.items(for: found))
        loading?.cancel()
        loading = Task { [weak self] in
            await source.load(found)
            guard let self, !Task.isCancelled, token == found else { return }
            show(source.items(for: found))
        }
    }

    private func show(_ found: [AutocompleteItem]) {
        items = found
        changed?()
    }

    func close() {
        loading?.cancel()
        let was = token != nil || isOpen
        token = nil
        if was { show([]) }
    }

    /// Esc.
    func dismiss() {
        if let token { dismissed = (token.range.location, token.trigger.character) }
        close()
    }

    /// Forgets everything, for another text.
    func reset() {
        dismissed = nil
        close()
    }

    func move(_ by: Int) { highlighted = max(0, min(selected + by, items.count - 1)) }

    /// The chosen item and the text it replaces. The list closes.
    func choose(_ index: Int? = nil) -> (range: NSRange, item: AutocompleteItem)? {
        let at = index ?? selected
        guard let token, items.indices.contains(at) else { return nil }
        let item = items[at]
        close()
        return (token.range, item)
    }
}
