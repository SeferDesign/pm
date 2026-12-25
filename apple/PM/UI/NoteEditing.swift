import Foundation

// The note editor's own rules, as pure functions of the text, so the Mac and iPhone/iPad text views only apply them and the web
// editor (`lib/…`) can keep the same ones. Ranges are in UTF-16 units, as `NSTextView` and `UITextView` count.

/// The checklist boxes in a note (`- [ ] buy milk`): finding them, ticking one, counting them, and finding the ones to make tasks of.
nonisolated enum NoteChecklist {
    /// A box: its three characters (`[ ]` or `[x]`) and whether it is ticked.
    nonisolated struct Box: Equatable, Sendable {
        var range: NSRange
        var checked: Bool
    }

    // A checklist item as the database counts them (api/src/pm-notes.js `checkTokens`): these exact pieces of text, so a list can show
    // "3 of 5 done" without loading every note's text. The editor counts the same way, so its number matches the list's.
    private static let openTokens = ["- [ ]", "* [ ]", "+ [ ]"]
    private static let doneTokens = ["- [x]", "- [X]", "* [x]", "* [X]", "+ [x]", "+ [X]"]

    private static let boxPattern = try! NSRegularExpression(pattern: #"^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(\[[ xX]\])"#, options: [.anchorsMatchLines])
    private static let openItem = try! NSRegularExpression(pattern: #"^[ \t]*[-*+][ \t]+\[ \][ \t]+(\S.*)$"#)
    private static let taskLink = try! NSRegularExpression(pattern: #"/tasks/\d+"#)

    /// Every box in the text, in order.
    static func boxes(in text: String) -> [Box] {
        let all = NSRange(location: 0, length: (text as NSString).length)
        return boxPattern.matches(in: text, range: all).map { match in
            let range = match.range(at: 1)
            return Box(range: range, checked: (text as NSString).substring(with: NSRange(location: range.location + 1, length: 1)) != " ")
        }
    }

    /// The box whose three characters hold `index`, if any.
    static func box(containing index: Int, in text: String) -> Box? {
        boxes(in: text).first { index >= $0.range.location && index < NSMaxRange($0.range) }
    }

    /// The edit that ticks or unticks a box, leaving `selection` where it was.
    static func flip(_ box: Box, selection: NSRange) -> MarkdownFormatting.Edit {
        MarkdownFormatting.Edit(range: NSRange(location: box.range.location + 1, length: 1), insert: box.checked ? " " : "x", selection: selection)
    }

    /// How many boxes the text has, and how many are ticked; nil when it has none.
    static func counts(in text: String) -> (done: Int, total: Int)? {
        func count(_ tokens: [String]) -> Int { tokens.reduce(0) { $0 + text.components(separatedBy: $1).count - 1 } }
        let done = count(doneTokens)
        let total = done + count(openTokens)
        return total == 0 ? nil : (done, total)
    }

    /// "3 of 5 done", for a note's subtitle and its row in a list.
    static func progress(done: Int, total: Int) -> String { "\(done) of \(total) done" }

    /// An unticked item that could become a task: the whole line (to find it again) and the words of the item as the task's title.
    nonisolated struct TaskLine: Equatable, Sendable {
        var line: String
        var title: String
    }

    /// The unticked items on the lines the selection touches (just the cursor's line when nothing is selected), leaving out the ones that
    /// already link to a pm task.
    static func taskLines(in text: String, selection: NSRange) -> [TaskLine] {
        let all = text as NSString
        guard selection.location <= all.length else { return [] }
        let covered = all.lineRange(for: NSRange(location: selection.location, length: min(selection.length, all.length - selection.location)))
        var found: [TaskLine] = []
        all.enumerateSubstrings(in: covered, options: [.byLines, .substringNotRequired]) { _, line, _, _ in
            let text = all.substring(with: line)
            let range = NSRange(location: 0, length: (text as NSString).length)
            guard let match = openItem.firstMatch(in: text, range: range), taskLink.firstMatch(in: text, range: range) == nil else { return }
            let title = (text as NSString).substring(with: match.range(at: 1)).trimmingCharacters(in: .whitespaces)
            if !title.isEmpty { found.append(TaskLine(line: text, title: title)) }
        }
        return found
    }

    /// ` → [Task 51](https://pm.example.com/tasks/51)`: what is put after an item once it is a task.
    static func taskSuffix(id: Int, web: String) -> String {
        " → [Task \(id)](\(web.hasSuffix("/") ? String(web.dropLast()) : web)/tasks/\(id))"
    }

    /// The edits that put a task's link after each item it was made from, last line first so the earlier edits stay where they are. An
    /// item is found by its line, and one that has a task link already is left alone.
    static func linking(_ text: String, made: [(line: String, id: Int)], web: String) -> [MarkdownFormatting.Edit] {
        let all = text as NSString
        var lines: [(text: String, end: Int)] = []
        all.enumerateSubstrings(in: NSRange(location: 0, length: all.length), options: [.byLines, .substringNotRequired]) { _, range, _, _ in
            lines.append((all.substring(with: range), NSMaxRange(range)))
        }
        var taken = Set<Int>()
        var edits: [MarkdownFormatting.Edit] = []
        for item in made {
            guard let at = lines.indices.first(where: { !taken.contains($0) && lines[$0].text == item.line && taskLink.firstMatch(in: lines[$0].text, range: NSRange(location: 0, length: (lines[$0].text as NSString).length)) == nil }) else { continue }
            taken.insert(at)
            let end = lines[at].end
            edits.append(.init(range: NSRange(location: end, length: 0), insert: taskSuffix(id: item.id, web: web), selection: NSRange(location: end, length: 0)))
        }
        return edits.sorted { $0.range.location > $1.range.location }
    }
}

/// The minimal change that turns one text into another, so the text view can take it as an edit it can undo rather than a new text.
nonisolated enum TextChange {
    /// `range` of `old` is to be replaced by `insert` to get `new`; nil when they are the same.
    static func between(_ old: String, _ new: String) -> (range: NSRange, insert: String)? {
        guard old != new else { return nil }
        let before = Array(old.utf16), after = Array(new.utf16)
        var start = 0
        while start < before.count, start < after.count, before[start] == after[start] { start += 1 }
        var tail = 0
        while tail < before.count - start, tail < after.count - start, before[before.count - 1 - tail] == after[after.count - 1 - tail] { tail += 1 }
        // Never cut an emoji (a surrogate pair) in half.
        if start > 0, UTF16.isLeadSurrogate(before[start - 1]) { start -= 1 }
        if tail > 0, UTF16.isTrailSurrogate(before[before.count - tail]) { tail -= 1 }
        let removed = before.count - start - tail
        let inserted = Array(after[start..<(after.count - tail)])
        return (NSRange(location: start, length: removed), String(decoding: inserted, as: UTF16.self))
    }
}

/// What can be put into a note from the Insert menu (and the `/` list).
nonisolated enum NoteBlock: String, CaseIterable, Identifiable, Sendable {
    case heading1, heading2, heading3, checklist, bullets, numbered, quote, code, divider, table, date

    var id: String { rawValue }

    var title: String {
        switch self {
        case .heading1: "Heading 1"
        case .heading2: "Heading 2"
        case .heading3: "Heading 3"
        case .checklist: "Checklist"
        case .bullets: "Bullet list"
        case .numbered: "Numbered list"
        case .quote: "Quote"
        case .code: "Code block"
        case .divider: "Divider"
        case .table: "Table"
        case .date: "Today's date"
        }
    }

    var icon: String {
        switch self {
        case .heading1: "heading-1"
        case .heading2: "heading-2"
        case .heading3: "heading-3"
        case .checklist: "list-todo"
        case .bullets: "list"
        case .numbered: "list-ordered"
        case .quote: "quote"
        case .code: "code-xml"
        case .divider: "minus"
        case .table: "table"
        case .date: "calendar-days"
        }
    }

    /// Menu groups, in order: what the Insert menu draws a line between.
    static let groups: [[NoteBlock]] = [[.heading1, .heading2, .heading3], [.checklist, .bullets, .numbered], [.quote, .code, .divider, .table], [.date]]

    /// The blocks whose name has the words typed (all of them for nothing typed).
    static func matching(_ query: String) -> [NoteBlock] {
        let words = query.lowercased().split(separator: " ")
        return allCases.filter { block in words.allSatisfy { block.title.lowercased().contains($0) || block.rawValue.contains($0) } }
    }

    /// The line a line-start marker goes on: its indent and the marker already there (a heading, bullet, number or quote mark).
    private static let marker = try! NSRegularExpression(pattern: #"^([ \t]*)((?:#{1,6}[ \t]+)|(?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?)|(?:\d+[.)][ \t]+)|(?:>[ \t]?))?"#)

    private var prefix: String? {
        switch self {
        case .heading1: "# "
        case .heading2: "## "
        case .heading3: "### "
        case .checklist: "- [ ] "
        case .bullets: "- "
        case .numbered: "1. "
        case .quote: "> "
        default: nil
        }
    }

    /// The edit that puts this block in at `selection`: a line-start marker is put on the cursor's line (or taken off again when it is
    /// already that one), a block on an empty line or after the cursor's line. `today` is "2026-12-20".
    func edit(in text: String, selection: NSRange, today: String) -> MarkdownFormatting.Edit {
        let all = text as NSString
        let at = min(selection.location, all.length)
        let line = all.lineRange(for: NSRange(location: at, length: 0))
        var content = line
        if content.length > 0, all.substring(with: NSRange(location: NSMaxRange(content) - 1, length: 1)) == "\n" { content.length -= 1 }
        let lineText = all.substring(with: content)
        let blank = lineText.trimmingCharacters(in: .whitespaces).isEmpty
        func caret(_ location: Int, _ length: Int = 0) -> NSRange { NSRange(location: location, length: length) }
        func length(_ text: String) -> Int { (text as NSString).length }

        if let prefix {
            let found = Self.marker.firstMatch(in: lineText, range: NSRange(location: 0, length: length(lineText)))
            let indent = found.map { $0.range(at: 1).length } ?? 0
            let old = found.map { $0.range(at: 2) } ?? NSRange(location: NSNotFound, length: 0)
            let oldLength = old.location == NSNotFound ? 0 : old.length
            let oldText = oldLength > 0 ? (lineText as NSString).substring(with: old) : ""
            // Choosing what the line already is takes it off.
            let insert = oldText == prefix ? "" : prefix
            let end = content.location + length(lineText) - oldLength + length(insert)
            return .init(range: NSRange(location: content.location + indent, length: oldLength), insert: insert, selection: caret(end))
        }
        switch self {
        case .date:
            return .init(range: selection, insert: today, selection: caret(selection.location + length(today)))
        case .code where selection.length > 0:
            let picked = all.substring(with: selection)
            return .init(range: selection, insert: "```\n\(picked)\n```", selection: caret(selection.location + 4, selection.length))
        case .code:
            return Self.place("```\n\n```\n", blank: blank, content: content, caret: 4, length: 0)
        case .divider:
            return Self.place("---\n", blank: blank, content: content, caret: 4, length: 0)
        default:
            return Self.place("| Column | Column |\n| --- | --- |\n|  |  |\n", blank: blank, content: content, caret: 2, length: 6)
        }
    }

    /// A block of lines on an empty line, or after the line the cursor is on (a line break first). `caret` is where the selection is in the block.
    private static func place(_ block: String, blank: Bool, content: NSRange, caret: Int, length: Int) -> MarkdownFormatting.Edit {
        if blank { return .init(range: content, insert: block, selection: NSRange(location: content.location + caret, length: length)) }
        let end = NSMaxRange(content)
        return .init(range: NSRange(location: end, length: 0), insert: "\n" + block, selection: NSRange(location: end + 1 + caret, length: length))
    }
}

/// A place a note can link to: a client, project, task or another note. Written as a Markdown link to the web app's page for it, the
/// way every client writes them (`[Title](https://pm.example.com/tasks/51)`): a task, client or project then shows as a chip.
nonisolated struct NoteLinkTarget: Identifiable, Hashable, Sendable {
    enum Kind: String, Sendable { case client, project, task, note }

    var kind: Kind
    var title: String
    var detail: String
    /// The page's path on the web app: "/tasks/51".
    var path: String
    var id: String { path }

    /// The Markdown link, with the words' brackets escaped.
    func markdown(web: String, words: String? = nil) -> String {
        let label = (words ?? title).replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "[", with: "\\[").replacingOccurrences(of: "]", with: "\\]")
        return "[\(label)](\(address(web: web)))"
    }

    /// The page's full address.
    func address(web: String) -> String { (web.hasSuffix("/") ? String(web.dropLast()) : web) + path }
}

/// The lines two texts differ in: what pm's version of a note has that the Mac's does not (removed) and the other way round (added).
nonisolated enum LineDiff {
    enum Kind: Sendable { case removed, added }

    nonisolated struct Line: Equatable, Sendable {
        var kind: Kind
        var text: String
    }

    private static func lines(_ text: String) -> [String] {
        text.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    }

    /// The changed lines going from `old` to `new`, in order: a longest-common-subsequence diff of whole lines (blanks at the ends of
    /// lines do not count as a change). Text that differs in too many lines to compare shows all of `old` as removed and all of `new` as added.
    static func changes(from old: String, to new: String) -> [Line] {
        let before = lines(old), after = lines(new)
        func same(_ left: String, _ right: String) -> Bool { left.trimmingCharacters(in: .whitespaces) == right.trimmingCharacters(in: .whitespaces) }
        var head = 0
        while head < before.count, head < after.count, same(before[head], after[head]) { head += 1 }
        var tail = 0
        while tail < before.count - head, tail < after.count - head, same(before[before.count - 1 - tail], after[after.count - 1 - tail]) { tail += 1 }
        let left = Array(before[head..<(before.count - tail)]), right = Array(after[head..<(after.count - tail)])
        guard !left.isEmpty || !right.isEmpty else { return [] }
        guard left.count * right.count <= 1_000_000 else { return left.map { Line(kind: .removed, text: $0) } + right.map { Line(kind: .added, text: $0) } }
        // table[i][j]: the length of the longest common run of left[i...] and right[j...].
        var table = Array(repeating: Array(repeating: 0, count: right.count + 1), count: left.count + 1)
        for i in stride(from: left.count - 1, through: 0, by: -1) {
            for j in stride(from: right.count - 1, through: 0, by: -1) {
                table[i][j] = same(left[i], right[j]) ? table[i + 1][j + 1] + 1 : max(table[i + 1][j], table[i][j + 1])
            }
        }
        var result: [Line] = []
        var i = 0, j = 0
        while i < left.count || j < right.count {
            if i < left.count, j < right.count, same(left[i], right[j]) { i += 1; j += 1 }
            else if j >= right.count || (i < left.count && table[i + 1][j] >= table[i][j + 1]) { result.append(Line(kind: .removed, text: left[i])); i += 1 }
            else { result.append(Line(kind: .added, text: right[j])); j += 1 }
        }
        return result
    }
}

extension NoteChecklist {
    /// Nothing but its title heading (or nothing at all): a note just made.
    static func isUnwritten(_ text: String) -> Bool {
        text.split(whereSeparator: \.isNewline).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }.allSatisfy { $0.hasPrefix("#") }
    }
}
