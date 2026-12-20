import Foundation
import Testing
@testable import PM

struct MarkdownFormattingTests {
    private func apply(_ edit: MarkdownFormatting.Edit, to text: String) -> String {
        (text as NSString).replacingCharacters(in: edit.range, with: edit.insert)
    }

    @Test func boldAndItalicWrapTheSelectionAndTakeTheMarkOffAgain() {
        let text = "say hello now"
        let wrapped = MarkdownFormatting.toggle("**", in: text, selection: NSRange(location: 4, length: 5))
        #expect(apply(wrapped, to: text) == "say **hello** now")
        #expect(wrapped.selection == NSRange(location: 6, length: 5))
        let marked = "say **hello** now"
        #expect(apply(MarkdownFormatting.toggle("**", in: marked, selection: NSRange(location: 6, length: 5)), to: marked) == "say hello now")
        #expect(apply(MarkdownFormatting.toggle("**", in: marked, selection: NSRange(location: 4, length: 9)), to: marked) == "say hello now")
        let empty = MarkdownFormatting.toggle("_", in: "ab", selection: NSRange(location: 1, length: 0))
        #expect(apply(empty, to: "ab") == "a__b")
        #expect(empty.selection == NSRange(location: 2, length: 0))
        // Italic inside bold is its own mark, not half of the bold one.
        #expect(apply(MarkdownFormatting.toggle("_", in: "**hi**", selection: NSRange(location: 2, length: 2)), to: "**hi**") == "**_hi_**")
    }

    @Test func aLinkTakesTheWordsAsItsTextOrASelectedAddressAsItsTarget() {
        let words = MarkdownFormatting.link(in: "see the docs", selection: NSRange(location: 4, length: 8))
        #expect(apply(words, to: "see the docs") == "see [the docs]()")
        #expect(words.selection == NSRange(location: 15, length: 0))
        let address = MarkdownFormatting.link(in: "https://example.com/a", selection: NSRange(location: 0, length: 21))
        #expect(apply(address, to: "https://example.com/a") == "[](https://example.com/a)")
        #expect(MarkdownFormatting.pasteLink(selected: "the docs", pasted: " https://example.com/x ") == "[the docs](https://example.com/x)")
        #expect(MarkdownFormatting.pasteLink(selected: "", pasted: "https://example.com") == nil)
        #expect(MarkdownFormatting.pasteLink(selected: "a\nb", pasted: "https://example.com") == nil)
        #expect(MarkdownFormatting.pasteLink(selected: "x", pasted: "not a link") == nil)
    }

    @Test func tabMovesTheListItemsSelectedAndLeavesOtherTextAlone() {
        let text = "intro\n- one\n- two\n1. three\nplain"
        let start = (text as NSString).range(of: "- one").location
        let end = (text as NSString).range(of: "three").upperBound
        let indented = MarkdownFormatting.shiftList(in: text, selection: NSRange(location: start, length: end - start), direction: 1)
        #expect(indented.map { apply($0, to: text) } == "intro\n  - one\n  - two\n   1. three\nplain")
        let deep = "a\n    - deep\n  - mid"
        let out = MarkdownFormatting.shiftList(in: deep, selection: NSRange(location: 2, length: (deep as NSString).length - 2), direction: -1)
        #expect(out.map { apply($0, to: deep) } == "a\n  - deep\n- mid")
        #expect(MarkdownFormatting.shiftList(in: "just words", selection: NSRange(location: 0, length: 4), direction: 1) == nil)
        #expect(MarkdownFormatting.shiftList(in: "words\n- item", selection: NSRange(location: 0, length: 3), direction: 1) == nil)
        // A cursor on a list item keeps its place in the line.
        let cursor = MarkdownFormatting.shiftList(in: "- one", selection: NSRange(location: 3, length: 0), direction: 1)
        #expect(cursor?.insert == "  - one")
        #expect(cursor?.selection == NSRange(location: 5, length: 0))
    }
}
