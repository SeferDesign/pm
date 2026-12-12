import SwiftUI

/// One block of a Markdown text.
nonisolated enum MarkdownBlock: Equatable, Sendable {
    case heading(level: Int, text: String)
    case paragraph(String)
    case code(String)
    case quote(String)
    case item(marker: String, text: String, indent: Int)
    /// A checklist item: `line` is its (1-based) line of the source, so ticking it can change that line.
    case task(checked: Bool, text: String, indent: Int, line: Int)
    case table([String])
    case rule
}

/// A small Markdown reader for text that comes from other systems (an issue body, a description): headings, paragraphs,
/// lists and checklists, quotes, fenced code, tables (shown as aligned text) and rules. Inline styling (bold, italic, code,
/// links) is left to `AttributedString`. HTML is not interpreted.
nonisolated enum MarkdownParser {
    static func blocks(_ source: String) -> [MarkdownBlock] {
        var blocks: [MarkdownBlock] = []
        var paragraph: [String] = []
        var quote: [String] = []
        var table: [String] = []
        var code: [String]?
        var fence = ""

        func flush() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: " "))); paragraph = [] }
            if !quote.isEmpty { blocks.append(.quote(quote.joined(separator: "\n"))); quote = [] }
            if !table.isEmpty { blocks.append(.table(table)); table = [] }
        }

        for (index, rawLine) in source.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
            let line = String(rawLine)
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if var open = code {
                if trimmed.hasPrefix(fence) { blocks.append(.code(open.joined(separator: "\n"))); code = nil } else { open.append(line); code = open }
                continue
            }
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                flush()
                fence = String(trimmed.prefix(3))
                code = []
                continue
            }
            if trimmed.isEmpty { flush(); continue }
            if let level = headingLevel(trimmed) {
                flush()
                blocks.append(.heading(level: level, text: String(trimmed.drop(while: { $0 == "#" })).trimmingCharacters(in: .whitespaces)))
            } else if trimmed.allSatisfy({ "-*_ ".contains($0) }) && trimmed.filter({ $0 != " " }).count >= 3 && Set(trimmed.filter { $0 != " " }).count == 1 {
                flush()
                blocks.append(.rule)
            } else if trimmed.hasPrefix(">") {
                if !paragraph.isEmpty || !table.isEmpty { flush() }
                quote.append(String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces))
            } else if trimmed.hasPrefix("|") {
                if !paragraph.isEmpty || !quote.isEmpty { flush() }
                // The |---|---| line under the header only separates it.
                if !trimmed.allSatisfy({ "|-: ".contains($0) }) { table.append(trimmed) }
            } else if let item = listItem(line, number: index + 1) {
                flush()
                blocks.append(item)
            } else {
                if !quote.isEmpty || !table.isEmpty { flush() }
                paragraph.append(trimmed)
            }
        }
        if let open = code { blocks.append(.code(open.joined(separator: "\n"))) }
        flush()
        return blocks
    }

    private static func headingLevel(_ line: String) -> Int? {
        let hashes = line.prefix(while: { $0 == "#" }).count
        guard (1...6).contains(hashes), line.dropFirst(hashes).first == " " else { return nil }
        return hashes
    }

    private static func listItem(_ line: String, number: Int) -> MarkdownBlock? {
        let indent = line.prefix(while: { $0 == " " || $0 == "\t" }).reduce(0) { $0 + ($1 == "\t" ? 4 : 1) } / 2
        let body = line.trimmingCharacters(in: .whitespaces)
        var marker: String?
        var rest = ""
        if let first = body.first, "-*+".contains(first), body.dropFirst().first == " " {
            marker = "•"
            rest = String(body.dropFirst(2))
        } else {
            let digits = body.prefix(while: \.isNumber)
            if !digits.isEmpty, body.dropFirst(digits.count).hasPrefix(". ") || body.dropFirst(digits.count).hasPrefix(") ") {
                marker = "\(digits)."
                rest = String(body.dropFirst(digits.count + 2))
            }
        }
        guard let mark = marker else { return nil }
        for (box, checked) in [("[ ] ", false), ("[x] ", true), ("[X] ", true)] where rest.hasPrefix(box) {
            return .task(checked: checked, text: String(rest.dropFirst(box.count)), indent: indent, line: number)
        }
        return .item(marker: mark, text: rest, indent: indent)
    }
}

/// Ticking a checkbox in a rendered text edits its source: the `[ ]` or `[x]` on that line is flipped and nothing else changes.
nonisolated enum MarkdownChecklist {
    /// The source with the checkbox on this (1-based) line flipped; the source itself when that line has none.
    static func toggled(_ source: String, line: Int) -> String {
        let item = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/
        var lines = source.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        guard lines.indices.contains(line - 1), let found = lines[line - 1].firstMatch(of: item) else { return source }
        let flipped = found.output.2 == " " ? "x" : " "
        lines[line - 1] = found.output.1 + flipped + found.output.3 + lines[line - 1].dropFirst(found.output.0.count)
        return lines.joined(separator: "\n")
    }
}

/// A checklist item's box: an outlined square, filled green with a check once ticked.
private struct ChecklistBox: View {
    var checked: Bool

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 4).strokeBorder(checked ? Theme.success : Theme.secondary, lineWidth: 1.5)
            if checked {
                RoundedRectangle(cornerRadius: 4).fill(Theme.success)
                Lucide("check", size: 11).foregroundStyle(Theme.canvas)
            }
        }
        .frame(width: 18, height: 18)
        .contentShape(Rectangle())
    }
}

/// A link to a pm task shown as a chip: the task's state as a circle and its title, the whole chip a button that opens the task.
struct TaskChip: View {
    var task: PMTask?
    var id: Int

    var body: some View {
        Button { Shared.router.openTask(id) } label: {
            HStack(spacing: 6) {
                StatusIcon(state: task?.state ?? "open", size: 14)
                Text(task?.title ?? "Task \(id)").font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
            }
            .padding(.horizontal, 9).padding(.vertical, 4)
            .background(Theme.raised, in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.divider))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(task.map { "\($0.title), \(StatusIcon.name($0.state))" } ?? "Task \(id)")
        .accessibilityHint("Opens the task")
        .contextMenu {
            Button("Open") { Shared.router.openTask(id) }
            if let task { Button("Copy URL") { Task { await Shared.session.copyURL(task) } } }
            if let title = task?.title { Button("Copy title") { Pasteboard.copy(title) } }
        }
    }
}

/// Markdown from another system, shown formatted in the app's type.
struct MarkdownView: View {
    var source: String
    /// With this, a checklist item's box can be ticked: it is given the item's line of the source.
    var onToggle: ((Int) -> Void)?
    /// A link to one of pm's own tasks (`https://pm.example.com/tasks/51`) alone on its line shows as a chip, and in a line of text
    /// opens the task in the app. Links to a task that cannot be read stay as they were written.
    var taskChips = true

    @State private var loader = TaskChipLoader()

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(MarkdownParser.blocks(source).enumerated()), id: \.offset) { _, block in
                // Text can be selected, but not around a checkbox: a selectable container takes the tap that would tick it.
                if case .task = block { view(for: block) } else { view(for: block).textSelection(.enabled) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .environment(\.openURL, OpenURLAction { url in
            guard taskChips, url.scheme == AppLink.scheme else { return .systemAction }
            Shared.router.handle(url)
            return .handled
        })
        .task(id: taskChips) { if taskChips { await loader.loadWebURL() } }
        .task(id: taskIDs) { if taskChips { await loader.load(taskIDs) } }
    }

    /// Every task the text links to (once the web app's address is known), so they are read together as the text changes.
    private var taskIDs: [Int] {
        guard taskChips, let web = loader.webURLs else { return [] }
        return TaskLink.links(in: source, webURLs: web).map(\.id)
    }

    /// A line made only of links to tasks the server can read: the tasks, to show as chips. Anything else is text.
    private func chips(in text: String) -> [Int]? {
        guard taskChips, let web = loader.webURLs, let ids = TaskLink.onlyTasks(in: text, webURLs: web),
              ids.allSatisfy({ !loader.missing.contains($0) }) else { return nil }
        return ids
    }

    private func chipRow(_ ids: [Int]) -> some View {
        FlowLayout(spacing: 6) { ForEach(Array(ids.enumerated()), id: \.offset) { _, id in TaskChip(task: loader.tasks[id], id: id) } }
    }

    @ViewBuilder
    private func view(for block: MarkdownBlock) -> some View {
        switch block {
        case .heading(let level, let text):
            Text(inline(text)).font(level == 1 ? Theme.heading : .system(size: level == 2 ? 14 : 13, weight: .semibold)).padding(.top, 4)
        case .paragraph(let text):
            if let ids = chips(in: text) { chipRow(ids) } else {
                Text(inline(text)).font(Theme.body).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
            }
        case .item(let marker, let text, let indent):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(marker).font(Theme.body).foregroundStyle(Theme.secondary).frame(minWidth: 16, alignment: .trailing)
                if let ids = chips(in: text) { chipRow(ids) } else {
                    Text(inline(text)).font(Theme.body).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.leading, CGFloat(indent) * 14)
        case .task(let checked, let text, let indent, let line):
            HStack(alignment: .top, spacing: 6) {
                if let onToggle {
                    Button { onToggle(line) } label: { ChecklistBox(checked: checked).frame(width: 28, height: 22) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(text)
                        .accessibilityValue(checked ? "Ticked" : "Not ticked")
                        .accessibilityAddTraits(.isToggle)
                        .help(checked ? "Untick" : "Tick")
                } else {
                    ChecklistBox(checked: checked).frame(width: 22, height: 22)
                }
                Text(inline(text)).font(Theme.body).foregroundStyle(checked ? Theme.secondary : Theme.primary).fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
                    .textSelection(.enabled)
            }
            .padding(.leading, CGFloat(indent) * 14)
        case .quote(let text):
            HStack(spacing: 8) {
                Rectangle().fill(Theme.divider).frame(width: 2)
                Text(inline(text)).font(Theme.body).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .fixedSize(horizontal: false, vertical: true)
        case .code(let text):
            Text(text).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.primary)
                .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
        case .table(let rows):
            Text(rows.map { $0.split(separator: "|", omittingEmptySubsequences: true).map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: "   ") }.joined(separator: "\n"))
                .font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.primary)
                .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: 6))
        case .rule:
            Divider().overlay(Theme.divider)
        }
    }

    private func inline(_ text: String) -> AttributedString {
        let text = taskChips && loader.webURLs != nil ? TaskLink.opening(in: text, webURLs: loader.webURLs ?? [], titles: loader.tasks.mapValues(\.title), except: loader.missing) : text
        return (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnly))) ?? AttributedString(text)
    }
}
