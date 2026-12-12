import SwiftUI
#if os(macOS)
import AppKit
typealias PlatformFont = NSFont
typealias PlatformColor = NSColor
#else
import UIKit
typealias PlatformFont = UIFont
typealias PlatformColor = UIColor
#endif

/// Markdown source with light highlighting (headings, emphasis, code, links, list markers). The text is never rewritten:
/// only its look changes. `selection` is the highlighted text; `selectionAction` adds an item to the text's context menu.
struct MarkdownTextEditor: View {
    @Binding var text: String
    @Binding var selection: String
    var selectionAction: (title: String, run: () -> Void)?
    /// Selectable and copyable, but not editable (a transcript beside your own notes).
    var readOnly = false
    /// Scrolls to the end whenever the text changes (a transcript that is still filling in).
    var followEnd = false

    var body: some View {
        Representable(text: $text, selection: $selection, selectionAction: selectionAction, readOnly: readOnly, followEnd: followEnd)
    }
}

/// The highlighting rules, shared by the Mac and iPhone/iPad text views.
@MainActor
enum MarkdownHighlighter {
    #if os(macOS)
    static let size = NSFont.systemFontSize + 1
    #else
    static let size = UIFont.preferredFont(forTextStyle: .body).pointSize
    #endif

    static var base: [NSAttributedString.Key: Any] {
        [.font: PlatformFont.systemFont(ofSize: size), .foregroundColor: PlatformColor(Theme.primary)]
    }

    private static func rule(_ pattern: String) -> NSRegularExpression {
        // The patterns are fixed, so this cannot fail.
        try! NSRegularExpression(pattern: pattern, options: [.anchorsMatchLines])
    }

    private static let heading = rule(#"^(#{1,6})\s.*$"#)
    private static let listMarker = rule(#"^\s*(?:[-*+]|\d+[.)])\s(?:\[[ xX]\]\s)?"#)
    private static let quote = rule(#"^>.*$"#)
    private static let fence = rule("^```[\\s\\S]*?^```")
    private static let inlineCode = rule("`[^`\\n]+`")
    private static let strong = rule(#"\*\*[^*\n]+\*\*|__[^_\n]+__"#)
    private static let emphasis = rule(#"(?<![*\w])\*[^*\n]+\*(?!\*)|(?<![_\w])_[^_\n]+_(?!_)"#)
    private static let link = rule(#"\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^)\n]+\)|https?://[^\s)>]+"#)

    static func trait(_ font: PlatformFont, bold: Bool = false, italic: Bool = false, size: CGFloat? = nil) -> PlatformFont {
        #if os(macOS)
        var result = size.map { NSFont.systemFont(ofSize: $0) } ?? font
        if bold { result = NSFontManager.shared.convert(result, toHaveTrait: .boldFontMask) }
        if italic { result = NSFontManager.shared.convert(result, toHaveTrait: .italicFontMask) }
        return result
        #else
        var traits = font.fontDescriptor.symbolicTraits
        if bold { traits.insert(.traitBold) }
        if italic { traits.insert(.traitItalic) }
        let descriptor = font.fontDescriptor.withSymbolicTraits(traits) ?? font.fontDescriptor
        return UIFont(descriptor: descriptor, size: size ?? font.pointSize)
        #endif
    }

    static func apply(to storage: NSTextStorage) {
        let text = storage.string as NSString
        let all = NSRange(location: 0, length: text.length)
        let body = PlatformFont.systemFont(ofSize: size)
        let mono = PlatformFont.monospacedSystemFont(ofSize: size - 1, weight: .regular)
        let secondary = PlatformColor(Theme.secondary)
        let accent = PlatformColor(Theme.accent)
        storage.beginEditing()
        storage.setAttributes(base, range: all)
        func each(_ rule: NSRegularExpression, _ body: (NSTextCheckingResult) -> Void) {
            rule.enumerateMatches(in: storage.string, range: all) { match, _, _ in if let match { body(match) } }
        }
        each(heading) { match in
            let level = match.range(at: 1).length
            storage.addAttribute(.font, value: trait(body, bold: true, size: size * (level == 1 ? 1.3 : level == 2 ? 1.15 : 1)), range: match.range)
        }
        each(quote) { storage.addAttribute(.foregroundColor, value: secondary, range: $0.range) }
        each(strong) { storage.addAttribute(.font, value: trait(body, bold: true), range: $0.range) }
        each(emphasis) { storage.addAttribute(.font, value: trait(body, italic: true), range: $0.range) }
        each(link) { storage.addAttribute(.foregroundColor, value: accent, range: $0.range) }
        each(listMarker) { storage.addAttribute(.foregroundColor, value: accent, range: $0.range) }
        each(inlineCode) { storage.addAttributes([.font: mono, .foregroundColor: secondary], range: $0.range) }
        each(fence) { storage.addAttributes([.font: mono, .foregroundColor: secondary], range: $0.range) }
        storage.endEditing()
    }
}

#if os(macOS)
private struct Representable: NSViewRepresentable {
    @Binding var text: String
    @Binding var selection: String
    var selectionAction: (title: String, run: () -> Void)?
    var readOnly = false
    var followEnd = false

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSTextView.scrollableTextView()
        scroll.drawsBackground = false
        guard let textView = scroll.documentView as? NSTextView else { return scroll }
        textView.isRichText = false
        textView.isEditable = !readOnly
        textView.isSelectable = true
        textView.allowsUndo = !readOnly
        textView.drawsBackground = false
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isAutomaticTextReplacementEnabled = false
        textView.textContainerInset = NSSize(width: 16, height: 14)
        textView.typingAttributes = MarkdownHighlighter.base
        textView.delegate = context.coordinator
        textView.string = text
        if let storage = textView.textStorage { MarkdownHighlighter.apply(to: storage) }
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let textView = scroll.documentView as? NSTextView, textView.string != text else { return }
        // A new chunk of transcript arrives: keep what is selected, and follow the end if the reader is at it (or has nothing yet).
        let selected = textView.selectedRange()
        let visible = scroll.contentView.bounds
        let atEnd = textView.string.isEmpty || textView.frame.height <= visible.height + 1 || visible.maxY >= textView.frame.maxY - 48
        textView.string = text
        if let storage = textView.textStorage { MarkdownHighlighter.apply(to: storage) }
        if readOnly, NSMaxRange(selected) <= (text as NSString).length { textView.setSelectedRange(selected) }
        if followEnd, atEnd { Self.scrollToEnd(textView) }
    }

    /// The new text has to be laid out before its end is known, and its height settles a moment after: scroll now and once more.
    private static func scrollToEnd(_ textView: NSTextView) {
        func scroll() {
            if let container = textView.textContainer { textView.layoutManager?.ensureLayout(for: container) }
            textView.scrollRangeToVisible(NSRange(location: (textView.string as NSString).length, length: 0))
        }
        scroll()
        DispatchQueue.main.async { scroll() }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: Representable
        init(_ parent: Representable) { self.parent = parent }

        func textDidChange(_ notification: Notification) {
            guard let textView = notification.object as? NSTextView else { return }
            if let storage = textView.textStorage { MarkdownHighlighter.apply(to: storage) }
            textView.typingAttributes = MarkdownHighlighter.base
            parent.text = textView.string
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard let textView = notification.object as? NSTextView else { return }
            let range = textView.selectedRange()
            parent.selection = range.length > 0 ? (textView.string as NSString).substring(with: range) : ""
        }

        func textView(_ view: NSTextView, menu: NSMenu, for event: NSEvent, at charIndex: Int) -> NSMenu? {
            guard let action = parent.selectionAction, view.selectedRange().length > 0 else { return menu }
            let item = NSMenuItem(title: action.title, action: #selector(runAction), keyEquivalent: "")
            item.target = self
            item.image = NSImage(systemSymbolName: "sparkles", accessibilityDescription: nil)
            menu.insertItem(item, at: 0)
            menu.insertItem(.separator(), at: 1)
            return menu
        }

        @objc private func runAction() { parent.selectionAction?.run() }
    }
}
#else
private struct Representable: UIViewRepresentable {
    @Binding var text: String
    @Binding var selection: String
    var selectionAction: (title: String, run: () -> Void)?
    var readOnly = false
    var followEnd = false

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let textView = UITextView()
        textView.backgroundColor = .clear
        textView.autocorrectionType = .default
        textView.smartQuotesType = .no
        textView.smartDashesType = .no
        textView.textContainerInset = UIEdgeInsets(top: 12, left: 12, bottom: 24, right: 12)
        textView.alwaysBounceVertical = true
        textView.isEditable = !readOnly
        textView.keyboardDismissMode = .interactive
        textView.typingAttributes = MarkdownHighlighter.base
        textView.delegate = context.coordinator
        textView.text = text
        MarkdownHighlighter.apply(to: textView.textStorage)
        return textView
    }

    func updateUIView(_ textView: UITextView, context: Context) {
        context.coordinator.parent = self
        guard textView.text != text else { return }
        textView.text = text
        MarkdownHighlighter.apply(to: textView.textStorage)
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: Representable
        init(_ parent: Representable) { self.parent = parent }

        func textViewDidChange(_ textView: UITextView) {
            let selected = textView.selectedRange
            MarkdownHighlighter.apply(to: textView.textStorage)
            textView.selectedRange = selected
            textView.typingAttributes = MarkdownHighlighter.base
            parent.text = textView.text
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            let range = textView.selectedRange
            parent.selection = range.length > 0 ? (textView.text as NSString).substring(with: range) : ""
        }

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard let action = parent.selectionAction, range.length > 0 else { return nil }
            let item = UIAction(title: action.title, image: UIImage(named: Lucide.asset("sparkles"))) { _ in action.run() }
            return UIMenu(children: [item] + suggestedActions)
        }
    }
}
#endif
