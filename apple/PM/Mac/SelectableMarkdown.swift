#if os(macOS)
import AppKit
import SwiftUI
import SeferUI
import SeferBrand

/// A stretch of Markdown that one selection can run through. SwiftUI keeps a selection inside one `Text`, so on the Mac the headings,
/// paragraphs, lists, checklists and quotes that follow each other are one read-only text view.
struct SelectableMarkdown: NSViewRepresentable {
    enum Piece: Equatable {
        case heading(level: Int, text: AttributedString)
        case paragraph(AttributedString)
        case item(marker: String, text: AttributedString, indent: Int)
        case task(checked: Bool, text: AttributedString, indent: Int, line: Int, label: String)
        case quote(AttributedString)
        // Only in a chat's answer (`MarkdownView.flowing`); elsewhere these are views of their own.
        case alert(kind: String, text: AttributedString)
        case code(String, language: String)
        case table(header: [AttributedString], aligns: [MarkdownAlign], rows: [[AttributedString]])
        case rule
    }

    var pieces: [Piece]
    /// With this, links to these addresses (and to notes) are drawn as chips.
    var chips: [String: TaskChipInfo]?
    /// As wide as its words, not as wide as it is offered (a message's bubble).
    var hugs = false
    var onToggle: ((Int) -> Void)?
    @Environment(\.openURL) private var openURL
    @Environment(\.onOpenLink) private var onOpenLink

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> MarkdownTextView {
        let view = MarkdownTextView.make()
        view.delegate = context.coordinator
        return view
    }

    func updateNSView(_ view: MarkdownTextView, context: Context) {
        context.coordinator.openURL = openURL
        context.coordinator.onOpenLink = onOpenLink
        let coordinator = context.coordinator
        view.open = { [weak coordinator] url, chip in coordinator?.open(url, chip: chip) }
        view.show(context.coordinator.content(pieces, tickable: onToggle != nil, chips: chips), onToggle: onToggle)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: MarkdownTextView, context: Context) -> CGSize? {
        let offered = proposal.width.flatMap { $0.isFinite ? $0 : nil }
        let used = context.coordinator.size(of: pieces, tickable: onToggle != nil, width: max(offered ?? 10_000, 40), chips: chips)
        return CGSize(width: hugs ? min(used.width, offered ?? used.width) : offered ?? used.width, height: used.height)
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var openURL: OpenURLAction?
        var onOpenLink: ((URL) -> Bool)?
        /// The pieces as last built, and their size at each width asked for. SwiftUI asks every text on the page its size whenever anything
        /// on it lays out (each key typed in a box, say), and building and laying one out again each time made typing crawl.
        private var built: (pieces: [Piece], tickable: Bool, chips: [String: TaskChipInfo]?, content: Content)?
        private var sizes: [CGFloat: CGSize] = [:]

        func content(_ pieces: [Piece], tickable: Bool, chips: [String: TaskChipInfo]? = nil) -> Content {
            if let built, built.tickable == tickable, built.chips == chips, built.pieces == pieces { return built.content }
            let content = SelectableMarkdown.build(pieces, tickable: tickable, chips: chips)
            built = (pieces, tickable, chips, content)
            sizes = [:]
            return content
        }

        func size(of pieces: [Piece], tickable: Bool, width: CGFloat, chips: [String: TaskChipInfo]? = nil) -> CGSize {
            let text = content(pieces, tickable: tickable, chips: chips).text
            if let size = sizes[width] { return size }
            // A window being resized asks for width after width: not all of them are worth keeping.
            if sizes.count >= 8 { sizes = [:] }
            let size = SelectableMarkdown.measure(text, width: width)
            sizes[width] = size
            return size
        }

        func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
            guard openURL != nil, let url = link as? URL ?? (link as? String).flatMap(URL.init(string:)) else { return false }
            open(url, chip: textView.textStorage?.attribute(.chip, at: charIndex, effectiveRange: nil) as? MarkdownChip)
            return true
        }

        /// A chip for an issue at its source opens in that source's app when it is installed; any other link goes where it points.
        func open(_ url: URL, chip: MarkdownChip?) {
            guard let source = chip?.info.source else { openURL?(url); return }
            if let onOpenLink, !onOpenLink(url) { return }
            NSWorkspace.shared.open(SourceLinks.destination(for: url, source: source))
        }
    }

    /// A checklist item's box, placed beside its first line.
    struct Box: Equatable {
        var location: Int
        var x: CGFloat
        var checked: Bool
        var line: Int
        var label: String
    }

    struct Content {
        var text: NSAttributedString
        var boxes: [Box]
        /// Where each code block's copy button goes.
        var codes: [CodeCopy] = []
    }

    struct CodeCopy: Equatable {
        var location: Int
        var text: String
        var language: String
    }

    static func build(_ pieces: [Piece], tickable: Bool, chips: [String: TaskChipInfo]? = nil) -> Content {
        var codes: [CodeCopy] = []
        func styled(_ content: AttributedString, size: CGFloat = 14 * Theme.scale, weight: NSFont.Weight = .regular,
                    color: NSColor = NSColor(Theme.primary)) -> NSAttributedString {
            self.styled(content, size: size, weight: weight, color: color, chips: chips)
        }
        let text = NSMutableAttributedString()
        var boxes: [Box] = []
        var afterTask = false
        for (index, piece) in pieces.enumerated() {
            let style = NSMutableParagraphStyle()
            var space: CGFloat = 8
            var isTask = false
            let paragraph = NSMutableAttributedString()
            switch piece {
            case .heading(let level, let content):
                space += 4
                let size = Theme.scale * (level <= 2 ? 14 : 13)
                paragraph.append(styled(content, size: size, weight: level == 1 ? .medium : .semibold, color: NSColor(Theme.primary)))
            case .paragraph(let content):
                paragraph.append(styled(content))
            case .item(let marker, let content, let indent):
                let left = CGFloat(indent) * 28
                let font = NSFont.systemFont(ofSize: 14 * Theme.scale)
                let column = max(16, ceil((marker as NSString).size(withAttributes: [.font: font]).width))
                style.firstLineHeadIndent = left
                style.headIndent = left + column + 6
                style.tabStops = [NSTextTab(textAlignment: .right, location: left + column), NSTextTab(textAlignment: .left, location: left + column + 6)]
                // Copied, the list reads as it was written: two spaces a step, and a dash for a bullet.
                paragraph.append(plain("\t", copiedAs: String(repeating: "  ", count: indent)))
                paragraph.append(plain(marker, copiedAs: marker == "•" ? "-" : marker))
                paragraph.append(plain("\t", copiedAs: " "))
                paragraph.append(styled(content))
            case .task(let checked, let content, let indent, let line, let label):
                isTask = true
                space += 2
                let left = CGFloat(indent) * 28
                style.firstLineHeadIndent = left + (tickable ? 34 : 28)
                style.headIndent = style.firstLineHeadIndent
                boxes.append(Box(location: text.length + (index > 0 ? 1 : 0), x: left, checked: checked, line: line, label: label))
                paragraph.append(styled(content, color: NSColor(checked ? Theme.secondary : Theme.primary)))
                if paragraph.length == 0 { paragraph.append(plain("\u{200B}", copiedAs: "")) }
                paragraph.addAttribute(.copyPrefix, value: String(repeating: "  ", count: indent) + (checked ? "- [x] " : "- [ ] "), range: NSRange(location: 0, length: 1))
            case .quote(let content):
                // Room for the bar the text view draws beside it.
                style.firstLineHeadIndent = 10
                style.headIndent = 10
                paragraph.append(styled(content, color: NSColor(Theme.secondary)))
                paragraph.addAttribute(.quoteBar, value: index, range: NSRange(location: 0, length: paragraph.length))
            case .alert(let kind, let content):
                let look = MarkdownAlert(kind)
                let block = NSTextBlock()
                block.setWidth(13, type: .absoluteValueType, for: .padding, edge: .minX)
                block.setWidth(10, type: .absoluteValueType, for: .padding, edge: .maxX)
                for edge in [NSRectEdge.minY, .maxY] { block.setWidth(8, type: .absoluteValueType, for: .padding, edge: edge) }
                block.setValue(100, type: .percentageValueType, for: .width)
                style.textBlocks = [block]
                let title = NSColor(look.color)
                paragraph.append(MarkdownMarks.attachment(MarkdownMarks.icon(look.icon, color: title), trailing: 6))
                paragraph.append(NSAttributedString(string: look.title + (content.characters.isEmpty ? "" : "\u{2028}"),
                                                    attributes: [.font: NSFont.systemFont(ofSize: 13 * Theme.scale, weight: .semibold), .foregroundColor: title]))
                paragraph.append(styled(content))
                paragraph.addAttribute(.box, value: MarkdownBox(.alert(kind)), range: NSRange(location: 0, length: paragraph.length))
            case .code(let code, let language):
                let block = NSTextBlock()
                for edge in [NSRectEdge.minX, .maxX, .minY, .maxY] { block.setWidth(8, type: .absoluteValueType, for: .padding, edge: edge) }
                // Room for the language and the copy button.
                block.setWidth(language.isEmpty ? 30 : 34 + CGFloat(language.count) * 7, type: .absoluteValueType, for: .padding, edge: .maxX)
                block.setValue(100, type: .percentageValueType, for: .width)
                style.textBlocks = [block]
                codes.append(CodeCopy(location: text.length + (index > 0 ? 1 : 0), text: code, language: language))
                paragraph.append(NSAttributedString(string: code.isEmpty ? " " : code.replacingOccurrences(of: "\n", with: "\u{2028}"),
                                                    attributes: [.font: NSFont.monospacedSystemFont(ofSize: 11 * Theme.scale, weight: .regular), .foregroundColor: NSColor(Theme.primary)]))
                paragraph.addAttribute(.box, value: MarkdownBox(.code), range: NSRange(location: 0, length: paragraph.length))
            case .table(let header, let aligns, let rows):
                let table = NSTextTable()
                table.numberOfColumns = max(header.count, 1)
                table.setValue(100, type: .percentageValueType, for: .width)
                let box = MarkdownBox(.table)
                let all = [header] + rows
                // Columns share the width by what is in them, so a column of long titles is not squeezed beside a column of dates.
                let wanted = (0..<table.numberOfColumns).map { column in
                    all.map { column < $0.count ? styled($0[column]).size().width + 24 : 0 }.max() ?? 0
                }
                let total = max(wanted.reduce(0, +), 1)
                for (row, cells) in all.enumerated() {
                    for (column, cell) in cells.enumerated() {
                        let block = NSTextTableBlock(table: table, startingRow: row, rowSpan: 1, startingColumn: column, columnSpan: 1)
                        for edge in [NSRectEdge.minX, .maxX] { block.setWidth(10, type: .absoluteValueType, for: .padding, edge: edge) }
                        for edge in [NSRectEdge.minY, .maxY] { block.setWidth(6, type: .absoluteValueType, for: .padding, edge: edge) }
                        if column < wanted.count { block.setValue(max(wanted[column] / total * 100, 10), type: .percentageValueType, for: .width) }
                        if row < all.count - 1 {
                            block.setWidth(1, type: .absoluteValueType, for: .border, edge: .maxY)
                            block.setBorderColor(NSColor(Theme.divider))
                        }
                        if row == 0 { block.backgroundColor = NSColor(Theme.raised) }
                        // The space above the table, as a margin on its first row: a cell's paragraph keeps no space before it.
                        if row == 0, index > 0 { block.setWidth(space, type: .absoluteValueType, for: .margin, edge: .minY) }
                        let cellStyle = NSMutableParagraphStyle()
                        cellStyle.textBlocks = [block]
                        let align = aligns.indices.contains(column) ? aligns[column] : .leading
                        cellStyle.alignment = align == .trailing ? .right : align == .center ? .center : .left
                        let words = NSMutableAttributedString(attributedString: row == 0
                            ? styled(cell, size: 13 * Theme.scale, weight: .medium, color: NSColor(Theme.secondary)) : styled(cell))
                        let last = row == all.count - 1 && column == cells.count - 1
                        if !last || words.length == 0 {
                            let ending = words.length > 0 ? words.attributes(at: words.length - 1, effectiveRange: nil).filter { $0.key == .font } : [:]
                            words.append(NSAttributedString(string: last ? "\u{200B}" : "\n", attributes: ending.merging([.copyAs: last ? "" : column == cells.count - 1 ? "\n" : "\t"]) { $1 }))
                        }
                        words.addAttributes([.paragraphStyle: cellStyle, .box: box], range: NSRange(location: 0, length: words.length))
                        paragraph.append(words)
                    }
                }
            case .rule:
                let block = NSTextBlock()
                block.setValue(100, type: .percentageValueType, for: .width)
                style.textBlocks = [block]
                paragraph.append(NSAttributedString(string: "\u{00A0}", attributes: [.font: NSFont.systemFont(ofSize: 6), .copyAs: "---", .box: MarkdownBox(.rule)]))
            }
            if afterTask { space += 3 }
            style.paragraphSpacingBefore = index == 0 ? 0 : space
            if index > 0 {
                // The break ends the paragraph before, so it takes that paragraph's look.
                text.append(NSAttributedString(string: "\n", attributes: text.length > 0 ? text.attributes(at: text.length - 1, effectiveRange: nil).filter { $0.key == .paragraphStyle || $0.key == .font } : [:]))
            }
            if case .table = piece {
                // Each cell has its own paragraph style, set above.
            } else {
                // Chips stand a little taller than their line, so lines that wrap keep apart.
                if chips != nil, style.textBlocks.isEmpty { style.lineSpacing = 5 }
                // A box keeps its distance with a margin: space before a paragraph would be inside it.
                if let block = style.textBlocks.first {
                    block.setWidth(style.paragraphSpacingBefore, type: .absoluteValueType, for: .margin, edge: .minY)
                    style.paragraphSpacingBefore = 0
                }
                paragraph.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: paragraph.length))
            }
            text.append(paragraph)
            afterTask = isTask
        }
        return Content(text: text, boxes: boxes, codes: codes)
    }

    private static func plain(_ string: String, copiedAs: String) -> NSAttributedString {
        NSAttributedString(string: string, attributes: [.font: NSFont.systemFont(ofSize: 14 * Theme.scale), .foregroundColor: NSColor(Theme.secondary), .copyAs: copiedAs])
    }

    /// Inline Markdown (bold, italic, code, strikethrough, links) as AppKit attributes.
    private static func styled(_ content: AttributedString, size: CGFloat, weight: NSFont.Weight, color: NSColor,
                               chips: [String: TaskChipInfo]?) -> NSAttributedString {
        let result = NSMutableAttributedString()
        for run in content.runs {
            let intent = run.inlinePresentationIntent ?? []
            let strong: NSFont.Weight = intent.contains(.stronglyEmphasized) ? .bold : weight
            var font = intent.contains(.code) ? NSFont.monospacedSystemFont(ofSize: size, weight: strong) : NSFont.systemFont(ofSize: size, weight: strong)
            if intent.contains(.emphasized) { font = NSFont(descriptor: font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.italic)), size: size) ?? font }
            var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
            if intent.contains(.strikethrough) { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if let link = run.link {
                attributes[.link] = link
                attributes[.foregroundColor] = NSColor(Theme.accent)
            }
            // A line break inside a block is not a new paragraph.
            let string = String(content[run.range].characters).replacingOccurrences(of: "\n", with: "\u{2028}")
            result.append(NSAttributedString(string: string, attributes: attributes))
        }
        if let chips { MarkdownMarks.chip(result, chips: chips) }
        return result
    }

    static func measure(_ text: NSAttributedString, width: CGFloat) -> CGSize {
        let storage = NSTextStorage(attributedString: text)
        let layout = NSLayoutManager()
        let container = NSTextContainer(size: NSSize(width: width, height: .greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        layout.addTextContainer(container)
        storage.addLayoutManager(layout)
        layout.ensureLayout(for: container)
        let used = layout.usedRect(for: container)
        return CGSize(width: ceil(used.maxX), height: ceil(used.maxY))
    }
}

extension NSAttributedString.Key {
    /// What a character is copied as, in place of itself.
    static let copyAs = NSAttributedString.Key("pmCopyAs")
    /// What is copied ahead of a character (a checklist item's box, which is not part of the text).
    static let copyPrefix = NSAttributedString.Key("pmCopyPrefix")
    /// A quote's text, which has a bar down its left.
    static let quoteBar = NSAttributedString.Key("pmQuoteBar")
}

/// The read-only text view behind `SelectableMarkdown`, with a real button for each checklist box.
final class MarkdownTextView: NSTextView {
    private var content = SelectableMarkdown.Content(text: NSAttributedString(), boxes: [])
    private var buttons: [NSHostingView<MarkdownCheckbox>] = []
    private var copiers: [NSHostingView<MarkdownCopyButton>] = []
    /// The link under the pointer.
    private(set) var hovered: NSRange?
    var open: ((URL, MarkdownChip?) -> Void)?

    static func make() -> MarkdownTextView {
        let storage = NSTextStorage()
        let layout = NSLayoutManager()
        let container = NSTextContainer(size: NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        storage.addLayoutManager(layout)
        layout.addTextContainer(container)
        let view = MarkdownTextView(frame: .zero, textContainer: container)
        view.isEditable = false
        view.isSelectable = true
        view.drawsBackground = false
        view.textContainerInset = .zero
        view.isVerticallyResizable = false
        view.isHorizontallyResizable = false
        // Links are colored as they are built: a chip is a link whose words are not.
        view.linkTextAttributes = [.cursor: NSCursor.pointingHand]
        return view
    }

    func show(_ next: SelectableMarkdown.Content, onToggle: ((Int) -> Void)?) {
        // Setting the same text again would drop the selection, and a reply still being written changes only past what is selected.
        if !next.text.isEqual(to: content.text) {
            let selected = selectedRange()
            let kept = selected.length > 0 && NSMaxRange(selected) <= next.text.length && NSMaxRange(selected) <= (textStorage?.length ?? 0)
                && (next.text.string as NSString).substring(with: selected) == (string as NSString).substring(with: selected)
            hover(nil)
            textStorage?.setAttributedString(next.text)
            if kept { setSelectedRange(selected) }
        }
        content = next
        while copiers.count > next.codes.count { copiers.removeLast().removeFromSuperview() }
        for (index, code) in next.codes.enumerated() {
            let button = MarkdownCopyButton(text: code.text, language: code.language)
            if index < copiers.count {
                copiers[index].rootView = button
            } else {
                let host = NSHostingView(rootView: button)
                copiers.append(host)
                addSubview(host)
            }
        }
        while buttons.count > next.boxes.count { buttons.removeLast().removeFromSuperview() }
        for (index, box) in next.boxes.enumerated() {
            let checkbox = MarkdownCheckbox(box: box, onToggle: onToggle)
            if index < buttons.count {
                buttons[index].rootView = checkbox
            } else {
                let button = NSHostingView(rootView: checkbox)
                buttons.append(button)
                addSubview(button)
            }
        }
        needsLayout = true
    }

    override func layout() {
        super.layout()
        guard let layoutManager, let textContainer else { return }
        layoutManager.ensureLayout(for: textContainer)
        for (box, button) in zip(content.boxes, buttons) where box.location < (textStorage?.length ?? 0) {
            let line = layoutManager.lineFragmentUsedRect(forGlyphAt: layoutManager.glyphIndexForCharacter(at: box.location), effectiveRange: nil)
            let size = button.fittingSize
            button.frame = NSRect(x: box.x, y: (line.maxY - 17 * Theme.scale / 2 - size.height / 2).rounded(), width: size.width, height: size.height)
        }
        for (code, button) in zip(content.codes, copiers) where code.location < (textStorage?.length ?? 0) {
            guard let block = blockRect(at: code.location) else { continue }
            let size = button.fittingSize
            button.frame = NSRect(x: block.maxX - size.width - 2, y: block.minY + 2, width: size.width, height: size.height)
        }
    }

    /// The box around the text block at a character, without the margin above it.
    private func blockRect(at location: Int) -> NSRect? {
        guard let layoutManager, let textStorage,
              let block = (textStorage.attribute(.paragraphStyle, at: location, effectiveRange: nil) as? NSParagraphStyle)?.textBlocks.last else { return nil }
        var rect = layoutManager.boundsRect(for: block, at: layoutManager.glyphIndexForCharacter(at: location), effectiveRange: nil)
        let margin = block.width(for: .margin, edge: .minY)
        rect.origin.y += margin
        rect.size.height -= margin
        return rect
    }

    /// The boxes of code, alerts and rules go under the text and its selection; a table's outline goes over its header's fill.
    private func drawBoxes(over: Bool) {
        guard let textStorage else { return }
        textStorage.enumerateAttribute(.box, in: NSRange(location: 0, length: textStorage.length)) { value, range, _ in
            guard let box = value as? MarkdownBox else { return }
            var union = NSRect.null
            (textStorage.string as NSString).enumerateSubstrings(in: range, options: [.byParagraphs, .substringNotRequired]) { _, _, enclosing, _ in
                if let rect = self.blockRect(at: enclosing.location) { union = union.union(rect) }
            }
            if !union.isNull, (box.kind == .table) == over { box.draw(in: union) }
        }
    }

    /// The capsules behind chips, one for each line a chip takes.
    private func drawChips() {
        guard let layoutManager, let textContainer, let textStorage else { return }
        textStorage.enumerateAttribute(.chip, in: NSRange(location: 0, length: textStorage.length)) { value, range, _ in
            guard value != nil else { return }
            let glyphs = layoutManager.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            let over = hovered.map { NSIntersectionRange($0, range).length > 0 } ?? false
            layoutManager.enumerateEnclosingRects(forGlyphRange: glyphs, withinSelectedGlyphRange: NSRange(location: NSNotFound, length: 0), in: textContainer) { rect, _ in
                // The line's own height, leaving out the space after it.
                let height = ceil(17 * Theme.scale) + 4
                let capsule = NSRect(x: rect.minX, y: rect.minY - 2, width: rect.width, height: height).insetBy(dx: 0.5, dy: 0.5)
                let path = NSBezierPath(roundedRect: capsule, xRadius: capsule.height / 2, yRadius: capsule.height / 2)
                NSColor(over ? Theme.hover : Theme.raised).setFill()
                path.fill()
                NSColor(over ? Theme.tertiary : Theme.divider).setStroke()
                path.stroke()
            }
        }
    }

    // MARK: The pointer

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        for area in trackingAreas where area.userInfo?["pm"] != nil { removeTrackingArea(area) }
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self, userInfo: ["pm": true]))
    }

    override func mouseMoved(with event: NSEvent) {
        super.mouseMoved(with: event)
        hover(link(at: convert(event.locationInWindow, from: nil))?.range)
    }

    override func mouseExited(with event: NSEvent) {
        super.mouseExited(with: event)
        hover(nil)
    }

    /// The link drawn at a point, not the nearest one to it.
    func link(at point: NSPoint) -> (url: URL, range: NSRange)? {
        guard let layoutManager, let textContainer, let textStorage, textStorage.length > 0 else { return nil }
        let glyph = layoutManager.glyphIndex(for: point, in: textContainer)
        guard layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: textContainer).insetBy(dx: 0, dy: -2).contains(point) else { return nil }
        var range = NSRange()
        let value = textStorage.attribute(.link, at: layoutManager.characterIndexForGlyph(at: glyph), longestEffectiveRange: &range,
                                          in: NSRange(location: 0, length: textStorage.length))
        guard let url = value as? URL ?? (value as? String).flatMap(URL.init(string:)) else { return nil }
        return (url, range)
    }

    /// A link under the pointer is underlined, and a chip is filled.
    func hover(_ range: NSRange?) {
        guard range != hovered, let layoutManager, let textStorage else { return }
        if let old = hovered, NSMaxRange(old) <= textStorage.length { layoutManager.removeTemporaryAttribute(.underlineStyle, forCharacterRange: old) }
        hovered = range
        if let range, textStorage.attribute(.chip, at: range.location, effectiveRange: nil) == nil {
            layoutManager.addTemporaryAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, forCharacterRange: range)
        }
        needsDisplay = true
    }

    /// A chip's own menu, as a chip that is a view has; anywhere else, the text's.
    override func menu(for event: NSEvent) -> NSMenu? {
        guard let found = link(at: convert(event.locationInWindow, from: nil)),
              let chip = textStorage?.attribute(.chip, at: found.range.location, effectiveRange: nil) as? MarkdownChip else { return super.menu(for: event) }
        return chip.menu { [weak self] in self?.open?(found.url, chip) }
    }

    /// The quotes' bars are drawn last, so a selection does not paint over them.
    override func draw(_ dirtyRect: NSRect) {
        drawBoxes(over: false)
        drawChips()
        super.draw(dirtyRect)
        drawBoxes(over: true)
        guard let layoutManager, let textContainer, let textStorage else { return }
        NSColor(Theme.divider).setFill()
        textStorage.enumerateAttribute(.quoteBar, in: NSRange(location: 0, length: textStorage.length)) { value, range, _ in
            guard value != nil else { return }
            let lines = layoutManager.boundingRect(forGlyphRange: layoutManager.glyphRange(forCharacterRange: range, actualCharacterRange: nil), in: textContainer)
            // The bounding box takes in the space above the paragraph, which the bar leaves out.
            let space = (textStorage.attribute(.paragraphStyle, at: range.location, effectiveRange: nil) as? NSParagraphStyle)?.paragraphSpacingBefore ?? 0
            NSRect(x: 0, y: lines.minY + space, width: 2, height: lines.height - space).fill()
        }
    }

    /// The selection as text, with list markers and checklist boxes written as Markdown writes them.
    static func copied(_ text: NSAttributedString, range: NSRange) -> String {
        var result = ""
        text.enumerateAttributes(in: range) { attributes, part, _ in
            if let prefix = attributes[.copyPrefix] as? String { result += prefix }
            var words = attributes[.copyAs] as? String ?? (text.string as NSString).substring(with: part)
            // A chip's words are held together on screen only.
            if attributes[.chip] != nil { words = words.replacingOccurrences(of: "\u{00A0}", with: " ").replacingOccurrences(of: "\u{2011}", with: "-") }
            result += words
        }
        return result.replacingOccurrences(of: "\u{2028}", with: "\n")
    }

    override var writablePasteboardTypes: [NSPasteboard.PasteboardType] { [.string] }

    override func writeSelection(to pboard: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
        guard type == .string, let textStorage else { return false }
        let selected = selectedRanges.map { Self.copied(textStorage, range: $0.rangeValue) }.joined(separator: "\n")
        return pboard.setString(selected, forType: .string)
    }
}

/// A checklist box in the text: a button where it can be ticked.
struct MarkdownCheckbox: View {
    var box: SelectableMarkdown.Box
    var onToggle: ((Int) -> Void)?

    var body: some View {
        if let onToggle {
            Button { onToggle(box.line) } label: { ChecklistBox(checked: box.checked).frame(width: 28, height: 22) }
                .buttonStyle(.plain)
                .accessibilityLabel(box.label)
                .accessibilityValue(box.checked ? "Ticked" : "Not ticked")
                .accessibilityAddTraits(.isToggle)
                .help(box.checked ? "Untick" : "Tick")
        } else {
            ChecklistBox(checked: box.checked).frame(width: 22, height: 22)
                .accessibilityLabel(box.checked ? "Ticked" : "Not ticked")
        }
    }
}
#endif
