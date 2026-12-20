import Foundation

/// Keystrokes for writing Markdown (⌘B, ⌘I, ⇧⌘K, Tab and Shift-Tab in a list, an address pasted over some words), as pure functions of
/// the text and the selection, so the Mac and iPhone/iPad text views only have to apply them. The web editor has the same rules
/// (`lib/markdown-format.js`). Ranges are in UTF-16 units, as `NSTextView` and `UITextView` count.
nonisolated enum MarkdownFormatting {
    /// What to change: the text in `range` becomes `insert`, and `selection` is where the selection ends up afterwards.
    nonisolated struct Edit: Equatable, Sendable {
        var range: NSRange
        var insert: String
        var selection: NSRange
    }

    private static func length(_ text: String) -> Int { (text as NSString).length }

    /// Wraps the selection in `mark` (`**` for bold, `_` for italic), or takes the mark off when it is already there. Nothing selected: an
    /// empty pair, the cursor between.
    static func toggle(_ mark: String, in text: String, selection: NSRange) -> Edit {
        let all = text as NSString
        let width = length(mark)
        let selected = all.substring(with: selection)
        if selection.length > 0, selection.location >= width, NSMaxRange(selection) + width <= all.length,
           all.substring(with: NSRange(location: selection.location - width, length: width)) == mark,
           all.substring(with: NSRange(location: NSMaxRange(selection), length: width)) == mark {
            return Edit(range: NSRange(location: selection.location - width, length: selection.length + 2 * width), insert: selected,
                        selection: NSRange(location: selection.location - width, length: selection.length))
        }
        if selection.length > 2 * width, selected.hasPrefix(mark), selected.hasSuffix(mark) {
            let inner = String(selected.dropFirst(mark.count).dropLast(mark.count))
            return Edit(range: selection, insert: inner, selection: NSRange(location: selection.location, length: length(inner)))
        }
        return Edit(range: selection, insert: mark + selected + mark, selection: NSRange(location: selection.location + width, length: selection.length))
    }

    private static func isAddress(_ text: String) -> Bool {
        text.range(of: #"^https?://\S+$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// A link from the selection: the words become its text with the cursor in the address; a selected address becomes the link's address
    /// with the cursor in its text.
    static func link(in text: String, selection: NSRange) -> Edit {
        let selected = (text as NSString).substring(with: selection)
        let trimmed = selected.trimmingCharacters(in: .whitespacesAndNewlines)
        if isAddress(trimmed) {
            return Edit(range: selection, insert: "[](\(trimmed))", selection: NSRange(location: selection.location + 1, length: 0))
        }
        return Edit(range: selection, insert: "[\(selected)]()", selection: NSRange(location: selection.location + 1 + length(selected) + 2, length: 0))
    }

    /// Pasting an address over some selected words makes them a link; nil for any other paste.
    static func pasteLink(selected: String, pasted: String?) -> String? {
        guard !selected.isEmpty, !selected.contains("\n"), let link = pasted?.trimmingCharacters(in: .whitespacesAndNewlines), isAddress(link) else { return nil }
        return "[\(selected)](\(link))"
    }

    /// Tab (`direction` 1) and Shift-Tab (-1) on list items: indents or outdents every selected line that is one (two spaces under a bullet,
    /// three under a number). Nil when none of the lines is a list item, so Tab keeps its usual meaning.
    static func shiftList(in text: String, selection: NSRange, direction: Int) -> Edit? {
        let all = text as NSString
        var span = selection
        if span.length > 0, all.character(at: NSMaxRange(span) - 1) == 10 { span.length -= 1 }
        let block = all.lineRange(for: span)
        var body = all.substring(with: block)
        let trailing = body.hasSuffix("\n")
        if trailing { body.removeLast() }
        var any = false
        var cursorDelta = 0
        var offset = block.location
        let shifted = body.components(separatedBy: "\n").map { line -> String in
            defer { offset += length(line) + 1 }
            guard let item = line.prefixMatch(of: /^(\s*)([-*+]|\d+[.)])\s+/) else { return line }
            any = true
            let width = item.output.2.first?.isNumber == true ? 3 : 2
            var changed = line
            if direction > 0 {
                changed = String(repeating: " ", count: width) + line
            } else {
                let spaces = line.prefix { $0 == " " }.count
                changed = spaces > 0 ? String(line.dropFirst(min(width, spaces))) : line.hasPrefix("\t") ? String(line.dropFirst()) : line
            }
            if selection.location >= offset, selection.location <= offset + length(line) { cursorDelta = length(changed) - length(line) }
            return changed
        }
        guard any else { return nil }
        let result = shifted.joined(separator: "\n")
        let new = selection.length == 0
            ? NSRange(location: max(block.location, selection.location + cursorDelta), length: 0)
            : NSRange(location: block.location, length: length(result))
        return Edit(range: NSRange(location: block.location, length: length(body)), insert: result, selection: new)
    }
}
