#if os(macOS)
import AppKit
import Testing
@testable import PM

struct SelectableMarkdownTests {
    @Test @MainActor func oneSelectionCoversParagraphsAndListItems() {
        let content = SelectableMarkdown.build([
            .paragraph("First paragraph."),
            .paragraph("Second one."),
            .item(marker: "•", text: "a bullet", indent: 0),
            .item(marker: "1.", text: "nested", indent: 1),
            .task(checked: true, text: "done", indent: 0, line: 6, label: "done"),
            .task(checked: false, text: "", indent: 0, line: 7, label: "")
        ], tickable: true)
        let copied = MarkdownTextView.copied(content.text, range: NSRange(location: 0, length: content.text.length))
        #expect(copied == "First paragraph.\nSecond one.\n- a bullet\n  1. nested\n- [x] done\n- [ ] ")
        #expect(content.boxes.map(\.line) == [6, 7])
        // Each box sits at the start of its own paragraph.
        #expect(content.boxes.map { (content.text.string as NSString).substring(with: NSRange(location: $0.location, length: 1)) } == ["d", "\u{200B}"])
    }

    @Test @MainActor func aRefreshKeepsTheSelection() {
        let pieces: [SelectableMarkdown.Piece] = [.heading(level: 2, text: "Steps"), .item(marker: "•", text: "one", indent: 0), .quote("said")]
        let view = MarkdownTextView.make()
        view.show(SelectableMarkdown.build(pieces, tickable: false), onToggle: nil)
        view.setSelectedRange(NSRange(location: 2, length: 8))
        view.show(SelectableMarkdown.build(pieces, tickable: false), onToggle: nil)
        #expect(view.selectedRange() == NSRange(location: 2, length: 8))
    }

    @Test @MainActor func unchangedTextIsBuiltOnceAndChangedTextIsMeasuredAgain() {
        let coordinator = SelectableMarkdown.Coordinator()
        let one: [SelectableMarkdown.Piece] = [.paragraph("one")]
        let built = coordinator.content(one, tickable: false).text
        #expect(coordinator.content(one, tickable: false).text === built)
        let short = coordinator.size(of: one, tickable: false, width: 300)
        let longer = coordinator.size(of: one + [.paragraph("two")], tickable: false, width: 300)
        #expect(longer.height > short.height)
        #expect(coordinator.size(of: one, tickable: false, width: 300) == short)
    }

    @Test @MainActor func aBreakInsideABlockStaysInOneParagraph() {
        let content = SelectableMarkdown.build([.quote(AttributedString("one\ntwo"))], tickable: false)
        #expect(content.text.string == "one\u{2028}two")
        #expect(MarkdownTextView.copied(content.text, range: NSRange(location: 0, length: content.text.length)) == "one\ntwo")
    }
}
#endif
