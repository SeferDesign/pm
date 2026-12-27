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
    }

    var pieces: [Piece]
    var onToggle: ((Int) -> Void)?
    @Environment(\.openURL) private var openURL

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> MarkdownTextView {
        let view = MarkdownTextView.make()
        view.delegate = context.coordinator
        return view
    }

    func updateNSView(_ view: MarkdownTextView, context: Context) {
        context.coordinator.openURL = openURL
        view.show(context.coordinator.content(pieces, tickable: onToggle != nil), onToggle: onToggle)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: MarkdownTextView, context: Context) -> CGSize? {
        let offered = proposal.width.flatMap { $0.isFinite ? $0 : nil }
        let used = context.coordinator.size(of: pieces, tickable: onToggle != nil, width: max(offered ?? 10_000, 40))
        return CGSize(width: offered ?? used.width, height: used.height)
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var openURL: OpenURLAction?
        /// The pieces as last built, and their size at each width asked for. SwiftUI asks every text on the page its size whenever anything
        /// on it lays out (each key typed in a box, say), and building and laying one out again each time made typing crawl.
        private var built: (pieces: [Piece], tickable: Bool, content: Content)?
        private var sizes: [CGFloat: CGSize] = [:]

        func content(_ pieces: [Piece], tickable: Bool) -> Content {
            if let built, built.tickable == tickable, built.pieces == pieces { return built.content }
            let content = SelectableMarkdown.build(pieces, tickable: tickable)
            built = (pieces, tickable, content)
            sizes = [:]
            return content
        }

        func size(of pieces: [Piece], tickable: Bool, width: CGFloat) -> CGSize {
            let text = content(pieces, tickable: tickable).text
            if let size = sizes[width] { return size }
            // A window being resized asks for width after width: not all of them are worth keeping.
            if sizes.count >= 8 { sizes = [:] }
            let size = SelectableMarkdown.measure(text, width: width)
            sizes[width] = size
            return size
        }

        func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
            guard let openURL, let url = link as? URL ?? (link as? String).flatMap(URL.init(string:)) else { return false }
            openURL(url)
            return true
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
    }

    static func build(_ pieces: [Piece], tickable: Bool) -> Content {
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
            }
            if afterTask { space += 3 }
            style.paragraphSpacingBefore = index == 0 ? 0 : space
            if index > 0 {
                // The break ends the paragraph before, so it takes that paragraph's look.
                text.append(NSAttributedString(string: "\n", attributes: text.length > 0 ? text.attributes(at: text.length - 1, effectiveRange: nil).filter { $0.key == .paragraphStyle || $0.key == .font } : [:]))
            }
            paragraph.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: paragraph.length))
            text.append(paragraph)
            afterTask = isTask
        }
        return Content(text: text, boxes: boxes)
    }

    private static func plain(_ string: String, copiedAs: String) -> NSAttributedString {
        NSAttributedString(string: string, attributes: [.font: NSFont.systemFont(ofSize: 14 * Theme.scale), .foregroundColor: NSColor(Theme.secondary), .copyAs: copiedAs])
    }

    /// Inline Markdown (bold, italic, code, strikethrough, links) as AppKit attributes.
    private static func styled(_ content: AttributedString, size: CGFloat = 14 * Theme.scale, weight: NSFont.Weight = .regular,
                               color: NSColor = NSColor(Theme.primary)) -> NSAttributedString {
        let result = NSMutableAttributedString()
        for run in content.runs {
            let intent = run.inlinePresentationIntent ?? []
            let strong: NSFont.Weight = intent.contains(.stronglyEmphasized) ? .bold : weight
            var font = intent.contains(.code) ? NSFont.monospacedSystemFont(ofSize: size, weight: strong) : NSFont.systemFont(ofSize: size, weight: strong)
            if intent.contains(.emphasized) { font = NSFont(descriptor: font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.italic)), size: size) ?? font }
            var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
            if intent.contains(.strikethrough) { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if let link = run.link { attributes[.link] = link }
            // A line break inside a block is not a new paragraph.
            let string = String(content[run.range].characters).replacingOccurrences(of: "\n", with: "\u{2028}")
            result.append(NSAttributedString(string: string, attributes: attributes))
        }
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
        view.linkTextAttributes = [.foregroundColor: NSColor(Theme.accent), .cursor: NSCursor.pointingHand]
        return view
    }

    func show(_ next: SelectableMarkdown.Content, onToggle: ((Int) -> Void)?) {
        // Setting the same text again would drop the selection.
        if !next.text.isEqual(to: content.text) { textStorage?.setAttributedString(next.text) }
        content = next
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
    }

    /// The quotes' bars are drawn last, so a selection does not paint over them.
    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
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
            result += attributes[.copyAs] as? String ?? (text.string as NSString).substring(with: part)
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
