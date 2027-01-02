import SwiftUI
import SeferBrand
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
    /// Lets the page make edits in the text view (the Insert menu, a task link after an item) as edits the person can undo, and read where the cursor is.
    var handle: MarkdownEditorHandle?
    /// Where the selection is (its place in the text, not the words, which `selection` has).
    var range: Binding<NSRange>?
    /// Not editable for now (a preview covers it), without losing its undo history.
    var paused = false
    /// The lists that open under the cursor as you type (`@` to link, `/` for blocks); the page owns it and says what is in them.
    var autocomplete: Autocomplete?
    /// Mac: Tab (outside a list item) moves on to the next field and Shift-Tab back, as in a form, instead of writing a tab (New task's description, so the
    /// whole form can be done from the keyboard). The web editor always does this.
    var tabMovesFocus = false
    /// ⌘↩ with the cursor in the text: send or save what is written.
    var onSubmit: (() -> Void)?
    /// Mac: larger text with more room between lines, for a note's own page.
    var roomy = false

    var body: some View {
        Representable(text: $text, selection: $selection, selectionAction: selectionAction, readOnly: readOnly, followEnd: followEnd,
                      handle: handle, range: range, paused: paused, autocomplete: autocomplete, tabMovesFocus: tabMovesFocus, onSubmit: onSubmit, roomy: roomy)
    }
}

/// How the page reaches the text view: it applies edits (undoable, like typing) and says where the cursor is. Set when the view is made.
@MainActor
final class MarkdownEditorHandle {
    fileprivate var applier: (([MarkdownFormatting.Edit], Bool) -> Void)?
    fileprivate var reader: (() -> NSRange)?
    fileprivate var focuser: (() -> Void)?

    /// Where the selection is now.
    var selectedRange: NSRange { reader?() ?? NSRange(location: 0, length: 0) }

    /// Makes the edits, in the order given. With `keepingSelection` the cursor stays where it was (moved along by an edit before it) instead of going where the last edit says.
    func apply(_ edits: [MarkdownFormatting.Edit], keepingSelection: Bool = false) { applier?(edits, keepingSelection) }
    func apply(_ edit: MarkdownFormatting.Edit) { applier?([edit], false) }
    func focus() { focuser?() }
    fileprivate var ender: (() -> Void)?
    /// Puts the cursor after the last character, ready to type.
    func focusAtEnd() { ender?() }
}

/// What Enter does in a list item of the text being written: start the next item at the same indent (a checklist item's box empty),
/// or, on an item with nothing in it, end the list. Shared by the Mac and iPhone/iPad text views; the web editor has the same rule.
nonisolated enum ListContinuation: Equatable, Sendable {
    /// The line break and the next item's start, to put at the cursor.
    case next(String)
    /// The item is empty: take its marker away.
    case end

    /// What Enter does with the cursor `column` characters into `line`; nil when the line is not a list item, or the cursor is inside its marker.
    static func onEnter(line: String, column: Int) -> ListContinuation? {
        let item = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\](?:\s+|$))?/
        guard let found = line.prefixMatch(of: item), column >= line.distance(from: line.startIndex, to: found.range.upperBound) else { return nil }
        if line[found.range.upperBound...].trimmingCharacters(in: .whitespaces).isEmpty {
            // A bullet or number with nothing after it, or a box with nothing after it: the list ends here.
            return .end
        }
        let marker = found.output.3.map { "\(Int($0).map { $0 + 1 } ?? 1)\(found.output.4 ?? ".")" } ?? String(found.output.2)
        return .next("\n\(found.output.1)\(marker)\(found.output.5)\(found.output.6 == nil ? "" : "[ ] ")")
    }
}

/// A picture pasted into the text: written as a placeholder at once, then swapped for its address once pm has kept it (shrunk first),
/// or taken away again with a banner saying why. The text keeps working meanwhile. Shared by the Mac and iPhone/iPad text views.
@MainActor
enum ImagePaste {
    private static var count = 0

    /// `insert` writes the placeholder at the cursor; `swap(old, new)` changes it later, wherever it has moved to.
    static func start(_ data: Data, insert: (String) -> Void, swap: @escaping (String, String) -> Void) {
        count += 1
        let marker = ImageUpload.placeholder(count)
        insert(marker + "\n")
        Task {
            do {
                guard let small = await Task.detached(operation: { ImageUpload.shrink(data) }).value else { throw APIError.badResponse }
                swap(marker, ImageUpload.markdown(try await Shared.session.uploadImage(small)))
            } catch {
                swap(marker + "\n", "")
                Shared.session.show(.failure, "Could not add the picture: \(error.localizedDescription)")
            }
        }
    }

    /// Whether a pasteboard that holds a picture means the picture: when it has no text, or only the address of the picture (copying an image
    /// in a browser puts its URL there too). Text with more to it is what was copied (a spreadsheet cell comes with a picture of itself).
    static func prefersImage(overText text: String?) -> Bool {
        guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return true }
        return text.range(of: #"^https?://\S+$"#, options: .regularExpression) != nil
    }

    /// `text` with the first `old` replaced by `new`; the range changed. The placeholder's own line break is taken along when it is only being removed.
    static func range(of old: String, in text: NSString) -> NSRange? {
        var found = text.range(of: old)
        if found.location == NSNotFound, old.hasSuffix("\n") { found = text.range(of: String(old.dropLast())) }
        return found.location == NSNotFound ? nil : found
    }
}

/// The highlighting rules, shared by the Mac and iPhone/iPad text views.
@MainActor
enum MarkdownHighlighter {
    static let size = BrandFont.native(.input).pointSize
    /// A designed note reads a little larger than the Mac's fields, and never smaller than typed text elsewhere.
    static let roomySize = max(BrandFont.nativeSized(15).pointSize, size)

    static var base: [NSAttributedString.Key: Any] { base(roomy: false) }

    static func base(roomy: Bool) -> [NSAttributedString.Key: Any] {
        var attributes: [NSAttributedString.Key: Any] = [.font: roomy ? PlatformFont.systemFont(ofSize: roomySize) : BrandFont.native(.input), .foregroundColor: PlatformColor(Theme.primary)]
        if roomy {
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineSpacing = 6
            attributes[.paragraphStyle] = paragraph
        }
        return attributes
    }

    private static func rule(_ pattern: String) -> NSRegularExpression {
        // The patterns are fixed, so this cannot fail.
        try! NSRegularExpression(pattern: pattern, options: [.anchorsMatchLines])
    }

    private static let heading = rule(#"^(#{1,6})\s.*$"#)
    private static let listMarker = rule(#"^\s*(?:[-*+]|\d+[.)])\s(?:\[[ xX]\]\s)?"#)
    private static let quote = rule(#"^>.*$"#)
    // A ticked item: its words are muted and struck through.
    private static let done = rule(#"^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[xX]\][ \t]+(.+)$"#)
    private static let fence = rule("^```[\\s\\S]*?^```")
    private static let inlineCode = rule("`[^`\\n]+`")
    private static let strong = rule(#"\*\*[^*\n]+\*\*|__[^_\n]+__"#)
    private static let emphasis = rule(#"(?<![*\w])\*[^*\n]+\*(?!\*)|(?<![_\w])_[^_\n]+_(?!_)"#)
    private static let link = rule(#"\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^)\n]+\)|https?://[^\s)>]+"#)

    static func trait(_ font: PlatformFont, bold: Bool = false, italic: Bool = false, size: CGFloat? = nil) -> PlatformFont {
        #if os(macOS)
        var result = size.map { BrandFont.nativeSized($0) } ?? font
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

    static func apply(to storage: NSTextStorage, roomy: Bool = false) {
        let size = roomy ? roomySize : size
        let text = storage.string as NSString
        let all = NSRange(location: 0, length: text.length)
        let body = PlatformFont.systemFont(ofSize: size)
        let mono = PlatformFont.monospacedSystemFont(ofSize: size - 1, weight: .regular)
        let secondary = PlatformColor(Theme.secondary)
        let accent = PlatformColor(Theme.accent)
        storage.beginEditing()
        storage.setAttributes(base(roomy: roomy), range: all)
        func each(_ rule: NSRegularExpression, _ body: (NSTextCheckingResult) -> Void) {
            rule.enumerateMatches(in: storage.string, range: all) { match, _, _ in if let match { body(match) } }
        }
        each(heading) { match in
            let level = match.range(at: 1).length
            storage.addAttribute(.font, value: trait(body, bold: true, size: size * (level == 1 ? (roomy ? 1.6 : 1.3) : level == 2 ? (roomy ? 1.2 : 1.15) : 1)), range: match.range)
            // Read as a page, the #s step back.
            if roomy { storage.addAttribute(.foregroundColor, value: PlatformColor(Theme.tertiary), range: match.range(at: 1)) }
        }
        each(quote) { storage.addAttribute(.foregroundColor, value: secondary, range: $0.range) }
        each(done) { storage.addAttributes([.foregroundColor: secondary, .strikethroughStyle: NSUnderlineStyle.single.rawValue], range: $0.range(at: 1)) }
        each(strong) { storage.addAttribute(.font, value: trait(body, bold: true), range: $0.range) }
        each(emphasis) { storage.addAttribute(.font, value: trait(body, italic: true), range: $0.range) }
        each(link) { storage.addAttribute(.foregroundColor, value: accent, range: $0.range) }
        each(listMarker) { storage.addAttribute(.foregroundColor, value: roomy ? PlatformColor(Theme.tertiary) : accent, range: $0.range) }
        each(inlineCode) { storage.addAttributes([.font: mono, .foregroundColor: secondary], range: $0.range) }
        each(fence) { storage.addAttributes([.font: mono, .foregroundColor: secondary], range: $0.range) }
        storage.endEditing()
    }
}

#if os(macOS)
/// An NSTextView that takes a picture from the pasteboard (a screenshot, an image copied from a page or an app, or an image file copied
/// in Finder) when there is no text to paste. A plain text view treats a pasteboard with only an image as nothing to paste and greys
/// Paste out, so it says it can read images and keeps Paste switched on for them.
final class PasteTextView: NSTextView {
    var onImage: ((Data) -> Void)?
    var onSubmit: (() -> Void)?
    /// ⌘B, ⌘I and ⇧⌘K write Markdown (`MarkdownFormatting`); off for text that is only read.
    var writesMarkdown = false

    /// Applies a Markdown edit as one change the person can undo.
    func apply(_ edit: MarkdownFormatting.Edit) {
        guard shouldChangeText(in: edit.range, replacementString: edit.insert) else { return }
        textStorage?.replaceCharacters(in: edit.range, with: edit.insert)
        didChangeText()
        setSelectedRange(edit.selection)
    }

    /// Applies edits one after the other. Keeping the selection, the cursor stays on its words: moved along by an edit before it.
    func apply(_ edits: [MarkdownFormatting.Edit], keepingSelection: Bool) {
        var kept = selectedRange()
        for edit in edits {
            if keepingSelection {
                let delta = (edit.insert as NSString).length - edit.range.length
                if edit.range.location <= kept.location { kept.location += delta } else if edit.range.location < NSMaxRange(kept) { kept.length += delta }
                kept.location = max(0, kept.location)
            }
            apply(edit)
        }
        if keepingSelection { setSelectedRange(NSRange(location: min(kept.location, (string as NSString).length), length: min(kept.length, max(0, (string as NSString).length - kept.location)))) }
    }

    /// The checklist box the point (in this view) is on, if any.
    private func box(at point: NSPoint) -> NoteChecklist.Box? {
        guard let window else { return nil }
        let near = characterIndexForInsertion(at: point)
        for box in NoteChecklist.boxes(in: string) where near >= box.range.location - 2 && near <= NSMaxRange(box.range) + 2 {
            let local = convert(window.convertFromScreen(firstRect(forCharacterRange: box.range, actualRange: nil)), from: nil)
            if local.insetBy(dx: -3, dy: -2).contains(point) { return box }
        }
        return nil
    }

    /// A click on a checklist box ticks it, as an edit like any other (it saves, and ⌘Z unticks it).
    override func mouseDown(with event: NSEvent) {
        let plain = event.modifierFlags.intersection([.shift, .command, .option, .control]).isEmpty
        if writesMarkdown, isEditable, plain, event.clickCount == 1, let box = box(at: convert(event.locationInWindow, from: nil)) {
            apply(NoteChecklist.flip(box, selection: selectedRange()))
            return
        }
        super.mouseDown(with: event)
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard writesMarkdown, window?.firstResponder === self, let key = event.charactersIgnoringModifiers?.lowercased() else { return super.performKeyEquivalent(with: event) }
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.capsLock, .numericPad, .function])
        // Return, or Enter on a number pad.
        if let onSubmit, flags == .command, key == "\r" || key == "\u{3}" { onSubmit(); return true }
        let selection = selectedRange()
        switch (key, flags) {
        case ("b", [.command]): apply(MarkdownFormatting.toggle("**", in: string, selection: selection))
        case ("i", [.command]): apply(MarkdownFormatting.toggle("_", in: string, selection: selection))
        case ("k", [.command, .shift]): apply(MarkdownFormatting.link(in: string, selection: selection))
        default: return super.performKeyEquivalent(with: event)
        }
        return true
    }

    override var readablePasteboardTypes: [NSPasteboard.PasteboardType] {
        onImage == nil ? super.readablePasteboardTypes : super.readablePasteboardTypes + [.png, .tiff, .fileURL]
    }

    override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
        if item.action == #selector(paste(_:)), onImage != nil, Self.hasImage(.general) { return true }
        return super.validateUserInterfaceItem(item)
    }

    override func paste(_ sender: Any?) {
        if let onImage, let data = Self.pastedImage(from: .general) { onImage(data); return }
        // An address pasted over some words makes them a link.
        let range = selectedRange()
        if writesMarkdown, range.length > 0, let link = MarkdownFormatting.pasteLink(selected: (string as NSString).substring(with: range), pasted: NSPasteboard.general.string(forType: .string)) {
            apply(MarkdownFormatting.Edit(range: range, insert: link, selection: NSRange(location: range.location + (link as NSString).length, length: 0)))
            return
        }
        super.paste(sender)
    }

    private static func imageFiles(_ board: NSPasteboard) -> [URL] {
        board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true, .urlReadingContentsConformToTypes: ["public.image"]]) as? [URL] ?? []
    }

    /// Whether a picture is there to paste, and no text that is the point of the paste.
    static func hasImage(_ board: NSPasteboard) -> Bool {
        if !imageFiles(board).isEmpty { return true }
        guard board.availableType(from: [.png, .tiff]) != nil else { return false }
        return ImagePaste.prefersImage(overText: board.string(forType: .string))
    }

    static func pastedImage(from board: NSPasteboard) -> Data? {
        // An image file copied in Finder also puts its name on the pasteboard as text: the file is what was copied.
        if let file = imageFiles(board).first, let data = try? Data(contentsOf: file) { return data }
        guard hasImage(board) else { return nil }
        return board.data(forType: .png) ?? board.data(forType: .tiff)
    }
}

private struct Representable: NSViewRepresentable {
    @Binding var text: String
    @Binding var selection: String
    var selectionAction: (title: String, run: () -> Void)?
    var readOnly = false
    var followEnd = false
    var handle: MarkdownEditorHandle?
    var range: Binding<NSRange>?
    var paused = false
    var autocomplete: Autocomplete?
    var tabMovesFocus = false
    var onSubmit: (() -> Void)?
    var roomy = false

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        // What NSTextView.scrollableTextView() makes, with a text view that also takes a pasted picture.
        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.drawsBackground = false
        let textView = PasteTextView()
        textView.minSize = .zero
        textView.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.textContainer?.widthTracksTextView = true
        scroll.documentView = textView
        if !readOnly {
            textView.onImage = { [weak textView] data in
                guard let textView else { return }
                ImagePaste.start(data, insert: { textView.insertText($0, replacementRange: textView.selectedRange()) }, swap: { old, new in
                    guard let range = ImagePaste.range(of: old, in: textView.string as NSString), textView.shouldChangeText(in: range, replacementString: new) else { return }
                    textView.textStorage?.replaceCharacters(in: range, with: new)
                    textView.didChangeText()
                })
            }
        }
        textView.isRichText = false
        textView.writesMarkdown = !readOnly
        textView.onSubmit = onSubmit
        // ⌘F: the find bar, for a long note or a transcript.
        textView.usesFindBar = true
        textView.isIncrementalSearchingEnabled = true
        textView.isEditable = !readOnly
        textView.isSelectable = true
        textView.allowsUndo = !readOnly
        textView.drawsBackground = false
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isAutomaticTextReplacementEnabled = false
        textView.textContainerInset = NSSize(width: 16, height: 14)
        textView.typingAttributes = MarkdownHighlighter.base(roomy: roomy)
        textView.delegate = context.coordinator
        textView.string = text
        if let storage = textView.textStorage { MarkdownHighlighter.apply(to: storage, roomy: roomy) }
        textView.isEditable = !readOnly && !paused
        context.coordinator.attach(textView)
        handle?.applier = { [weak textView] edits, keep in textView?.apply(edits, keepingSelection: keep) }
        handle?.reader = { [weak textView] in textView?.selectedRange() ?? NSRange(location: 0, length: 0) }
        handle?.focuser = { [weak textView] in textView.map { $0.window?.makeFirstResponder($0) } }
        handle?.ender = { [weak textView] in
            guard let textView, textView.isEditable else { return }
            textView.window?.makeFirstResponder(textView)
            textView.setSelectedRange(NSRange(location: (textView.string as NSString).length, length: 0))
            textView.scrollRangeToVisible(textView.selectedRange())
        }
        return scroll
    }

    static func dismantleNSView(_ scroll: NSScrollView, coordinator: Coordinator) {
        coordinator.presenter.hide()
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let textView = scroll.documentView as? NSTextView else { return }
        context.coordinator.attach(textView)
        if paused { autocomplete?.close() }
        (textView as? PasteTextView)?.onSubmit = onSubmit
        if !readOnly {
            let editable = !paused
            if textView.isEditable != editable {
                textView.isEditable = editable
                if !editable, textView.window?.firstResponder === textView { textView.window?.makeFirstResponder(nil) }
            }
        }
        guard textView.string != text else { return }
        // Text the page changed (a box ticked in the preview, a draft brought back): put in as an edit, so ⌘Z still has everything typed before it.
        if !readOnly, let change = TextChange.between(textView.string, text) {
            context.coordinator.quiet = true
            defer { context.coordinator.quiet = false }
            if textView.shouldChangeText(in: change.range, replacementString: change.insert) {
                textView.textStorage?.replaceCharacters(in: change.range, with: change.insert)
                textView.didChangeText()
                return
            }
        }
        // A new chunk of transcript arrives: keep what is selected, and follow the end if the reader is at it (or has nothing yet).
        let selected = textView.selectedRange()
        let visible = scroll.contentView.bounds
        let atEnd = textView.string.isEmpty || textView.frame.height <= visible.height + 1 || visible.maxY >= textView.frame.maxY - 48
        textView.string = text
        if let storage = textView.textStorage { MarkdownHighlighter.apply(to: storage, roomy: roomy) }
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
        /// The page itself is changing the text (so the text it holds is already the new one, and nothing typed is meant).
        var quiet = false
        let presenter = AutocompletePresenter()
        private weak var attached: Autocomplete?
        init(_ parent: Representable) { self.parent = parent }

        /// Draws the page's list under the cursor whenever it changes.
        func attach(_ textView: NSTextView) {
            if parent.autocomplete == nil { attached?.close(); attached = nil }
            guard !parent.readOnly, let autocomplete = parent.autocomplete, autocomplete !== attached else { return }
            attached = autocomplete
            autocomplete.changed = { [weak self, weak textView, weak autocomplete] in
                guard let self, let textView, let autocomplete else { return }
                presenter.show(autocomplete, under: textView) { [weak self, weak textView] index in
                    if let textView { self?.accept(index, in: textView) }
                }
            }
        }

        private func accept(_ index: Int? = nil, in textView: NSTextView) {
            guard let autocomplete = attached, let (range, item) = autocomplete.choose(index), let view = textView as? PasteTextView else { return }
            let cursor = range.location + (item.cursor ?? (item.insert as NSString).length)
            // What is put in is not typing: it opens no list of its own.
            attached = nil
            view.apply(MarkdownFormatting.Edit(range: range, insert: item.insert, selection: NSRange(location: cursor, length: 0)))
            attached = autocomplete
            item.run?()
        }

        func textDidEndEditing(_ notification: Notification) { attached?.close() }

        func textDidChange(_ notification: Notification) {
            guard let textView = notification.object as? NSTextView else { return }
            // Restyling the whole text lays it out again, which scrolled a growing description (the New task form) back and forth when the
            // typing reached the bottom: keep where the view was looking, then make sure the cursor is in it.
            let scroll = textView.enclosingScrollView
            let origin = scroll?.contentView.bounds.origin
            if let storage = textView.textStorage { MarkdownHighlighter.apply(to: storage, roomy: parent.roomy) }
            if let scroll, let origin {
                scroll.contentView.scroll(to: origin)
                scroll.reflectScrolledClipView(scroll.contentView)
            }
            textView.scrollRangeToVisible(textView.selectedRange())
            textView.typingAttributes = MarkdownHighlighter.base(roomy: parent.roomy)
            if !quiet {
                parent.text = textView.string
                attached?.update(text: textView.string, caret: textView.selectedRange().location)
            } else {
                attached?.close()
            }
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard let textView = notification.object as? NSTextView else { return }
            let range = textView.selectedRange()
            parent.selection = range.length > 0 ? (textView.string as NSString).substring(with: range) : ""
            if let binding = parent.range, binding.wrappedValue != range { binding.wrappedValue = range }
            if attached?.token != nil { attached?.update(text: textView.string, caret: range.length == 0 ? range.location : 0) }
        }

        /// Return in a list item: the next item, or the end of the list on an empty one.
        func textView(_ view: NSTextView, doCommandBy selector: Selector) -> Bool {
            if let autocomplete = attached, autocomplete.isOpen {
                switch selector {
                case #selector(NSResponder.moveUp(_:)): autocomplete.move(-1); return true
                case #selector(NSResponder.moveDown(_:)): autocomplete.move(1); return true
                case #selector(NSResponder.insertNewline(_:)), #selector(NSResponder.insertTab(_:)): accept(in: view); return true
                case #selector(NSResponder.cancelOperation(_:)), #selector(NSTextView.complete(_:)): autocomplete.dismiss(); return true
                default: break
                }
            }
            // Tab and Shift-Tab move the list items selected; anywhere else they keep their usual meaning.
            if !parent.readOnly, selector == #selector(NSResponder.insertTab(_:)) || selector == #selector(NSResponder.insertBacktab(_:)) {
                let direction = selector == #selector(NSResponder.insertTab(_:)) ? 1 : -1
                guard let edit = MarkdownFormatting.shiftList(in: view.string, selection: view.selectedRange(), direction: direction), let field = view as? PasteTextView else {
                    // Not in a list: in a form's field, Tab goes on to the next field (Shift-Tab back).
                    guard parent.tabMovesFocus else { return false }
                    if direction > 0 { view.window?.selectNextKeyView(view) } else { view.window?.selectPreviousKeyView(view) }
                    return true
                }
                field.apply(edit)
                return true
            }
            guard selector == #selector(NSResponder.insertNewline(_:)), !parent.readOnly else { return false }
            let range = view.selectedRange()
            let text = view.string as NSString
            guard range.length == 0 else { return false }
            let line = text.lineRange(for: NSRange(location: range.location, length: 0))
            var lineText = text.substring(with: line)
            if lineText.hasSuffix("\n") { lineText.removeLast() }
            let lineLength = (lineText as NSString).length
            guard let action = ListContinuation.onEnter(line: lineText, column: range.location - line.location) else { return false }
            let target: (NSRange, String)
            switch action {
            case .next(let insert): target = (range, insert)
            case .end: target = (NSRange(location: line.location, length: lineLength), "")
            }
            guard view.shouldChangeText(in: target.0, replacementString: target.1) else { return true }
            view.textStorage?.replaceCharacters(in: target.0, with: target.1)
            view.didChangeText()
            view.setSelectedRange(NSRange(location: target.0.location + (target.1 as NSString).length, length: 0))
            return true
        }

        func textView(_ view: NSTextView, menu: NSMenu, for event: NSEvent, at charIndex: Int) -> NSMenu? {
            guard let action = parent.selectionAction, view.selectedRange().length > 0 else { return menu }
            let item = NSMenuItem(title: action.title, action: #selector(runAction), keyEquivalent: "")
            item.target = self
            item.image = Lucide.menuImage("wand")
            menu.insertItem(item, at: 0)
            menu.insertItem(.separator(), at: 1)
            return menu
        }

        @objc private func runAction() { parent.selectionAction?.run() }
    }
}
#else
/// A UITextView that takes a pasted picture when there is no text to paste.
private final class PasteTextView: UITextView, UIGestureRecognizerDelegate {
    var onImage: ((Data) -> Void)?
    var onSubmit: (() -> Void)?
    var writesMarkdown = false
    /// The list open above the keyboard, for a hardware keyboard's arrows.
    var listing: Autocomplete?

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        // A tap on a checklist box ticks it (alongside the tap that puts the cursor there).
        let tap = UITapGestureRecognizer(target: self, action: #selector(tappedBox(_:)))
        tap.delegate = self
        addGestureRecognizer(tap)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    /// Applies a Markdown edit through the text view's own editing, so the change can be undone, then tells the delegate so the page saves it.
    func apply(_ edit: MarkdownFormatting.Edit) {
        guard let start = position(from: beginningOfDocument, offset: edit.range.location), let end = position(from: start, offset: edit.range.length),
              let range = textRange(from: start, to: end) else { return }
        replace(range, withText: edit.insert)
        selectedRange = edit.selection
        delegate?.textViewDidChange?(self)
    }

    /// Applies edits one after the other. Keeping the selection, the cursor stays on its words: moved along by an edit before it.
    func apply(_ edits: [MarkdownFormatting.Edit], keepingSelection: Bool) {
        var kept = selectedRange
        for edit in edits {
            if keepingSelection {
                let delta = (edit.insert as NSString).length - edit.range.length
                if edit.range.location <= kept.location { kept.location += delta } else if edit.range.location < NSMaxRange(kept) { kept.length += delta }
                kept.location = max(0, kept.location)
            }
            apply(edit)
        }
        if keepingSelection {
            let length = (text as NSString).length
            selectedRange = NSRange(location: min(kept.location, length), length: min(kept.length, max(0, length - kept.location)))
        }
    }

    private func box(at point: CGPoint) -> NoteChecklist.Box? {
        guard let near = closestPosition(to: point) else { return nil }
        let index = offset(from: beginningOfDocument, to: near)
        for box in NoteChecklist.boxes(in: text) where index >= box.range.location - 2 && index <= NSMaxRange(box.range) + 2 {
            guard let start = position(from: beginningOfDocument, offset: box.range.location), let end = position(from: start, offset: box.range.length),
                  let range = textRange(from: start, to: end) else { continue }
            if firstRect(for: range).insetBy(dx: -6, dy: -4).contains(point) { return box }
        }
        return nil
    }

    @objc private func tappedBox(_ tap: UITapGestureRecognizer) {
        guard writesMarkdown, isEditable, let box = box(at: tap.location(in: self)) else { return }
        apply(NoteChecklist.flip(box, selection: selectedRange))
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    // A hardware keyboard: ⌘B, ⌘I and ⇧⌘K write Markdown, and ⌘↩ sends where the text is something to send.
    override var keyCommands: [UIKeyCommand]? {
        guard writesMarkdown else { return super.keyCommands }
        if listing?.isOpen == true {
            let keys = [(UIKeyCommand.inputUpArrow, #selector(listUp)), (UIKeyCommand.inputDownArrow, #selector(listDown)), (UIKeyCommand.inputEscape, #selector(listClose))]
            return keys.map { input, action in
                let command = UIKeyCommand(input: input, modifierFlags: [], action: action)
                command.wantsPriorityOverSystemBehavior = true
                return command
            }
        }
        var send: [UIKeyCommand] = []
        if onSubmit != nil {
            let command = UIKeyCommand(title: "Send", action: #selector(submit), input: "\r", modifierFlags: .command)
            command.wantsPriorityOverSystemBehavior = true
            send = [command]
        }
        return (super.keyCommands ?? []) + send + [
            UIKeyCommand(title: "Bold", action: #selector(bold), input: "b", modifierFlags: .command),
            UIKeyCommand(title: "Italic", action: #selector(italic), input: "i", modifierFlags: .command),
            UIKeyCommand(title: "Link", action: #selector(linkSelection), input: "k", modifierFlags: [.command, .shift])
        ]
    }

    @objc private func submit() { onSubmit?() }
    @objc private func listUp() { listing?.move(-1) }
    @objc private func listDown() { listing?.move(1) }
    @objc private func listClose() { listing?.dismiss() }
    @objc private func bold() { apply(MarkdownFormatting.toggle("**", in: text, selection: selectedRange)) }
    @objc private func italic() { apply(MarkdownFormatting.toggle("_", in: text, selection: selectedRange)) }
    @objc private func linkSelection() { apply(MarkdownFormatting.link(in: text, selection: selectedRange)) }

    private var hasImage: Bool {
        let board = UIPasteboard.general
        return onImage != nil && board.hasImages && ImagePaste.prefersImage(overText: board.hasStrings ? board.string : nil)
    }

    private var pastedImage: Data? { hasImage ? UIPasteboard.general.image?.pngData() : nil }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), hasImage { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    override func paste(_ sender: Any?) {
        if let data = pastedImage { onImage?(data); return }
        // An address pasted over some words makes them a link.
        let range = selectedRange
        if writesMarkdown, range.length > 0, let link = MarkdownFormatting.pasteLink(selected: (text as NSString).substring(with: range), pasted: UIPasteboard.general.string) {
            apply(MarkdownFormatting.Edit(range: range, insert: link, selection: NSRange(location: range.location + (link as NSString).length, length: 0)))
            return
        }
        super.paste(sender)
    }
}

private struct Representable: UIViewRepresentable {
    @Binding var text: String
    @Binding var selection: String
    var selectionAction: (title: String, run: () -> Void)?
    var readOnly = false
    var followEnd = false
    var handle: MarkdownEditorHandle?
    var range: Binding<NSRange>?
    var paused = false
    var autocomplete: Autocomplete?
    /// Only the Mac editor moves focus on Tab (the iPhone and iPad have no tab key to write).
    var tabMovesFocus = false
    var onSubmit: (() -> Void)?
    /// The Mac's only: here the text follows Dynamic Type.
    var roomy = false

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let textView = PasteTextView()
        textView.backgroundColor = .clear
        textView.autocorrectionType = .default
        textView.smartQuotesType = .no
        textView.smartDashesType = .no
        textView.textContainerInset = UIEdgeInsets(top: 12, left: 12, bottom: 24, right: 12)
        textView.alwaysBounceVertical = true
        textView.isEditable = !readOnly
        textView.writesMarkdown = !readOnly
        textView.onSubmit = onSubmit
        // ⌘F with a keyboard, and Find in the edit menu.
        textView.isFindInteractionEnabled = true
        textView.keyboardDismissMode = .interactive
        textView.typingAttributes = MarkdownHighlighter.base
        textView.delegate = context.coordinator
        textView.text = text
        MarkdownHighlighter.apply(to: textView.textStorage)
        if !readOnly {
            textView.onImage = { [weak textView, coordinator = context.coordinator] data in
                guard let textView else { return }
                ImagePaste.start(data, insert: { textView.insertText($0) }, swap: { old, new in
                    guard let range = ImagePaste.range(of: old, in: textView.text as NSString) else { return }
                    textView.textStorage.replaceCharacters(in: range, with: new)
                    coordinator.textViewDidChange(textView)
                })
            }
        }
        textView.isEditable = !readOnly && !paused
        context.coordinator.attach(textView)
        handle?.applier = { [weak textView] edits, keep in textView?.apply(edits, keepingSelection: keep) }
        handle?.reader = { [weak textView] in textView?.selectedRange ?? NSRange(location: 0, length: 0) }
        handle?.focuser = { [weak textView] in _ = textView?.becomeFirstResponder() }
        handle?.ender = { [weak textView] in
            guard let textView, textView.isEditable else { return }
            _ = textView.becomeFirstResponder()
            textView.selectedRange = NSRange(location: (textView.text as NSString).length, length: 0)
            textView.scrollRangeToVisible(textView.selectedRange)
        }
        return textView
    }

    func updateUIView(_ textView: UITextView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.attach(textView)
        if paused { autocomplete?.close() }
        (textView as? PasteTextView)?.onSubmit = onSubmit
        if !readOnly {
            let editable = !paused
            if textView.isEditable != editable {
                textView.isEditable = editable
                if !editable { textView.resignFirstResponder() }
            }
        }
        guard textView.text != text else { return }
        // Text the page changed (a box ticked in the preview, a draft brought back): put in as an edit, so undo still has everything typed before it.
        if !readOnly, let change = TextChange.between(textView.text, text), let textView = textView as? PasteTextView {
            context.coordinator.quiet = true
            defer { context.coordinator.quiet = false }
            let selected = textView.selectedRange
            textView.apply(.init(range: change.range, insert: change.insert, selection: selected))
            MarkdownHighlighter.apply(to: textView.textStorage)
            return
        }
        textView.text = text
        MarkdownHighlighter.apply(to: textView.textStorage)
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: Representable
        /// The page itself is changing the text (so the text it holds is already the new one, and nothing typed is meant).
        var quiet = false
        private let presenter = AutocompletePresenter()
        private weak var attached: Autocomplete?
        init(_ parent: Representable) { self.parent = parent }

        /// Draws the page's list above the keyboard whenever it changes.
        func attach(_ textView: UITextView) {
            if parent.autocomplete == nil { attached?.close(); attached = nil }
            guard !parent.readOnly, let autocomplete = parent.autocomplete, autocomplete !== attached else { return }
            attached = autocomplete
            (textView as? PasteTextView)?.listing = autocomplete
            autocomplete.changed = { [weak self, weak textView, weak autocomplete] in
                guard let self, let textView, let autocomplete else { return }
                presenter.show(autocomplete, under: textView) { [weak self, weak textView] index in
                    if let textView { self?.accept(index, in: textView) }
                }
            }
        }

        private func accept(_ index: Int? = nil, in textView: UITextView) {
            guard let autocomplete = attached, let (range, item) = autocomplete.choose(index), let view = textView as? PasteTextView else { return }
            let cursor = range.location + (item.cursor ?? (item.insert as NSString).length)
            // What is put in is not typing: it opens no list of its own.
            attached = nil
            view.apply(MarkdownFormatting.Edit(range: range, insert: item.insert, selection: NSRange(location: cursor, length: 0)))
            attached = autocomplete
            item.run?()
        }

        func textViewDidEndEditing(_ textView: UITextView) { attached?.close() }

        func textViewDidChange(_ textView: UITextView) {
            let selected = textView.selectedRange
            MarkdownHighlighter.apply(to: textView.textStorage)
            textView.selectedRange = selected
            textView.typingAttributes = MarkdownHighlighter.base
            if !quiet {
                parent.text = textView.text
                attached?.update(text: textView.text, caret: textView.selectedRange.location)
            } else {
                attached?.close()
            }
        }

        /// Return takes the list's line; in a list item it starts the next item, or ends the list on an empty one.
        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText replacement: String) -> Bool {
            if replacement == "\n" || replacement == "\t", attached?.isOpen == true {
                accept(in: textView)
                return false
            }
            guard replacement == "\n", range.length == 0, !parent.readOnly else { return true }
            let text = textView.text as NSString
            let line = text.lineRange(for: range)
            var lineText = text.substring(with: line)
            if lineText.hasSuffix("\n") { lineText.removeLast() }
            guard let action = ListContinuation.onEnter(line: lineText, column: range.location - line.location) else { return true }
            let target: (NSRange, String)
            switch action {
            case .next(let insert): target = (range, insert)
            case .end: target = (NSRange(location: line.location, length: (lineText as NSString).length), "")
            }
            textView.textStorage.replaceCharacters(in: target.0, with: target.1)
            textView.selectedRange = NSRange(location: target.0.location + (target.1 as NSString).length, length: 0)
            textViewDidChange(textView)
            return false
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            let range = textView.selectedRange
            parent.selection = range.length > 0 ? (textView.text as NSString).substring(with: range) : ""
            if let binding = parent.range, binding.wrappedValue != range { binding.wrappedValue = range }
            if attached?.token != nil { attached?.update(text: textView.text, caret: range.length == 0 ? range.location : 0) }
        }

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard let action = parent.selectionAction, range.length > 0 else { return nil }
            let item = UIAction(title: action.title, image: UIImage(named: Lucide.asset("wand"))) { _ in action.run() }
            return UIMenu(children: [item] + suggestedActions)
        }
    }
}
#endif
