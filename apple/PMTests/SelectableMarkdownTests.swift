#if os(macOS)
import AppKit
import Testing
import SeferUI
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

    @Test @MainActor func oneSelectionCoversCodeTablesAndAlerts() {
        let content = SelectableMarkdown.build([
            .paragraph("Before."),
            .table(header: ["Task", "Due"], aligns: [.leading, .trailing], rows: [["Post", "Friday"]]),
            .alert(kind: "tip", text: "Test it."),
            .code("a()\nb()", language: "js"),
            .rule,
            .paragraph("After.")
        ], tickable: false)
        let copied = MarkdownTextView.copied(content.text, range: NSRange(location: 0, length: content.text.length))
        #expect(copied == "Before.\nTask\tDue\nPost\tFriday\nTip\nTest it.\na()\nb()\n---\nAfter.")
        #expect(content.codes.map(\.text) == ["a()\nb()"])
    }

    @Test @MainActor func aTableKeepsItsDistanceFromWhatIsAboveIt() {
        func margins(_ pieces: [SelectableMarkdown.Piece]) -> [CGFloat] {
            let text = SelectableMarkdown.build(pieces, tickable: false).text
            var found: [CGFloat] = []
            text.enumerateAttribute(.paragraphStyle, in: NSRange(location: 0, length: text.length)) { value, _, _ in
                for case let block as NSTextTableBlock in (value as? NSParagraphStyle)?.textBlocks ?? [] { found.append(block.width(for: .margin, edge: .minY)) }
            }
            return found
        }
        let table = SelectableMarkdown.Piece.table(header: ["A"], aligns: [.leading], rows: [["b"]])
        #expect(margins([.paragraph("Above."), table]) == [8, 0])
        #expect(margins([table]) == [0, 0])
    }

    @Test @MainActor func aLinkWithSomethingToShowIsAChipThatCopiesAsItsTitle() throws {
        let long = "Reminders go out an hour late in daylight saving time for every single clinic"
        let text = try AttributedString(markdown: "See [x](seferpm://task/16), [the notes](seferpm://note/2) and [a page](https://example.com).")
        let chips = ["seferpm://task/16": TaskChipInfo(id: 16, title: long)]
        let content = SelectableMarkdown.build([.paragraph(text)], tickable: false, chips: .pm(chips))
        var shown: [TaskChipInfo.Kind] = []
        content.text.enumerateAttribute(.chip, in: NSRange(location: 0, length: content.text.length)) { value, _, _ in
            if let chip = value as? MarkdownChip { if let info = chip.value.base as? TaskChipInfo { shown.append(info.kind) } }
        }
        #expect(shown == [.task, .note])
        // Its title is cut short on screen, and copied whole.
        #expect(content.text.string.contains("…"))
        #expect(MarkdownTextView.copied(content.text, range: NSRange(location: 0, length: content.text.length)) == "See \(long), the notes and a page.")
    }

    @Test @MainActor func aReplyStillBeingWrittenKeepsTheSelection() {
        let view = MarkdownTextView.make()
        view.show(SelectableMarkdown.build([.paragraph("The first line.")], tickable: false), onToggle: nil)
        view.setSelectedRange(NSRange(location: 4, length: 5))
        view.show(SelectableMarkdown.build([.paragraph("The first line."), .paragraph("And more.")], tickable: false), onToggle: nil)
        #expect(view.selectedRange() == NSRange(location: 4, length: 5))
    }

    @Test @MainActor func aBreakInsideABlockStaysInOneParagraph() {
        let content = SelectableMarkdown.build([.quote(AttributedString("one\ntwo"))], tickable: false)
        #expect(content.text.string == "one\u{2028}two")
        #expect(MarkdownTextView.copied(content.text, range: NSRange(location: 0, length: content.text.length)) == "one\ntwo")
    }
}
#endif
