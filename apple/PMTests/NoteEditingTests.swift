import Foundation
import Testing
@testable import PM

struct NoteEditingTests {
    private func apply(_ edit: MarkdownFormatting.Edit, to text: String) -> String {
        (text as NSString).replacingCharacters(in: edit.range, with: edit.insert)
    }

    private func applyAll(_ edits: [MarkdownFormatting.Edit], to text: String) -> String {
        edits.reduce(text) { apply($1, to: $0) }
    }

    // MARK: Boxes

    @Test func aBoxIsFoundOnAnyBulletOrNumberAndFlippedWithoutTouchingTheRest() {
        let text = "- [ ] one\n* [x] two\n+ [X] three\n1. [ ] four\n- not a box\n-[ ] nor this\n"
        let boxes = NoteChecklist.boxes(in: text)
        #expect(boxes.map(\.checked) == [false, true, true, false])
        let first = boxes[0]
        #expect(apply(NoteChecklist.flip(first, selection: NSRange(location: 3, length: 0)), to: text).hasPrefix("- [x] one\n* [x] two"))
        let second = boxes[1]
        #expect(apply(NoteChecklist.flip(second, selection: NSRange(location: 0, length: 0)), to: text).contains("* [ ] two"))
        #expect(NoteChecklist.box(containing: first.range.location + 1, in: text)?.checked == false)
        #expect(NoteChecklist.box(containing: 40, in: text) == nil)
    }

    @Test func theCountsAreTheServersTokens() {
        #expect(NoteChecklist.counts(in: "no boxes here") == nil)
        let counts = NoteChecklist.counts(in: "- [ ] a\n- [x] b\n* [X] c\n+ [ ] d\n- [ ] e")
        #expect(counts?.done == 2 && counts?.total == 5)
        #expect(NoteChecklist.progress(done: 3, total: 5) == "3 of 5 done")
    }

    // MARK: Tasks from items

    @Test func unlinkedUntickedItemsUnderTheCursorOrSelectionOfferATask() {
        let text = "- [ ] call Dana\n- [x] done already\n- [ ] send quote → [Task 9](https://pm.example.com/tasks/9)\n- [ ] book room\nplain line"
        #expect(NoteChecklist.taskLines(in: text, selection: NSRange(location: 3, length: 0)).map(\.title) == ["call Dana"])
        #expect(NoteChecklist.taskLines(in: text, selection: NSRange(location: 0, length: (text as NSString).length)).map(\.title) == ["call Dana", "book room"])
        #expect(NoteChecklist.taskLines(in: text, selection: NSRange(location: 20, length: 0)).isEmpty)
        #expect(NoteChecklist.taskLines(in: text, selection: NSRange(location: (text as NSString).length, length: 0)).isEmpty)
    }

    @Test func aLinkToEachNewTaskIsPutAfterItsItemAndNeverTwice() {
        let text = "- [ ] call Dana\n- [ ] book room\n- [ ] call Dana"
        let made: [(line: String, id: Int)] = [("- [ ] call Dana", 4), ("- [ ] book room", 5), ("- [ ] call Dana", 6)]
        let edits = NoteChecklist.linking(text, made: made, web: "https://pm.example.com/")
        #expect(edits.count == 3)
        #expect(edits.map(\.range.location) == edits.map(\.range.location).sorted(by: >))
        let result = applyAll(edits, to: text)
        #expect(result == "- [ ] call Dana → [Task 4](https://pm.example.com/tasks/4)\n- [ ] book room → [Task 5](https://pm.example.com/tasks/5)\n- [ ] call Dana → [Task 6](https://pm.example.com/tasks/6)")
        // Linked lines are not offered again, nor linked a second time.
        #expect(NoteChecklist.linking(result, made: [("- [ ] call Dana → [Task 4](https://pm.example.com/tasks/4)", 7)], web: "https://pm.example.com").isEmpty)
        #expect(NoteChecklist.taskLines(in: result, selection: NSRange(location: 0, length: (result as NSString).length)).isEmpty)
    }

    // MARK: Text change

    @Test func aTextChangeIsTheSmallestEditAndNeverCutsAnEmoji() {
        #expect(TextChange.between("same", "same") == nil)
        let change = TextChange.between("- [ ] one", "- [x] one")
        #expect(change?.range == NSRange(location: 3, length: 1) && change?.insert == "x")
        let grown = TextChange.between("ab", "a123b")
        #expect(grown?.range == NSRange(location: 1, length: 0) && grown?.insert == "123")
        let emoji = TextChange.between("a😀b", "a😁b")
        #expect(emoji?.range == NSRange(location: 1, length: 2) && emoji?.insert == "😁")
    }

    // MARK: Blocks

    @Test func blocksPutTheirMarkerOnTheLineAndTakeItOffWhenChosenAgain() {
        let today = "2026-12-20"
        #expect(apply(NoteBlock.heading2.edit(in: "Title", selection: NSRange(location: 2, length: 0), today: today), to: "Title") == "## Title")
        #expect(apply(NoteBlock.heading1.edit(in: "## Title", selection: NSRange(location: 3, length: 0), today: today), to: "## Title") == "# Title")
        #expect(apply(NoteBlock.heading1.edit(in: "# Title", selection: NSRange(location: 3, length: 0), today: today), to: "# Title") == "Title")
        #expect(apply(NoteBlock.checklist.edit(in: "  - item", selection: NSRange(location: 4, length: 0), today: today), to: "  - item") == "  - [ ] item")
        #expect(apply(NoteBlock.numbered.edit(in: "", selection: NSRange(location: 0, length: 0), today: today), to: "") == "1. ")
        #expect(apply(NoteBlock.quote.edit(in: "line one\nline two", selection: NSRange(location: 10, length: 0), today: today), to: "line one\nline two") == "line one\n> line two")
        #expect(apply(NoteBlock.date.edit(in: "on  ok", selection: NSRange(location: 3, length: 0), today: today), to: "on  ok") == "on 2026-12-20 ok")
    }

    @Test func aBlockOfLinesGoesOnAnEmptyLineOrAfterTheCurrentOne() {
        let today = "2026-12-20"
        #expect(apply(NoteBlock.divider.edit(in: "", selection: NSRange(location: 0, length: 0), today: today), to: "") == "---\n")
        #expect(apply(NoteBlock.divider.edit(in: "text", selection: NSRange(location: 2, length: 0), today: today), to: "text") == "text\n---\n")
        let code = NoteBlock.code.edit(in: "", selection: NSRange(location: 0, length: 0), today: today)
        #expect(apply(code, to: "") == "```\n\n```\n" && code.selection == NSRange(location: 4, length: 0))
        let wrapped = NoteBlock.code.edit(in: "let x = 1", selection: NSRange(location: 0, length: 9), today: today)
        #expect(apply(wrapped, to: "let x = 1") == "```\nlet x = 1\n```")
        #expect(apply(NoteBlock.table.edit(in: "", selection: NSRange(location: 0, length: 0), today: today), to: "").hasPrefix("| Column | Column |\n| --- | --- |"))
    }

    @Test func theBlockListNarrowsByWhatIsTypedAndEveryBlockHasAnIcon() {
        #expect(NoteBlock.matching("").count == NoteBlock.allCases.count)
        #expect(NoteBlock.matching("head").map(\.self) == [.heading1, .heading2, .heading3])
        #expect(NoteBlock.matching("check").first == .checklist)
        #expect(NoteBlock.matching("zzz").isEmpty)
        #expect(NoteBlock.groups.flatMap { $0 }.count == NoteBlock.allCases.count)
        #expect(NoteBlock.allCases.allSatisfy { !$0.icon.isEmpty && !$0.title.isEmpty })
    }

    // MARK: Links

    @Test func aLinkIsMarkdownToTheWebPageWithItsWordsEscaped() {
        let task = NoteLinkTarget(kind: .task, title: "Fix [urgent] bug", detail: "", path: "/tasks/51")
        #expect(task.markdown(web: "https://pm.example.com/") == #"[Fix \[urgent\] bug](https://pm.example.com/tasks/51)"#)
        #expect(task.markdown(web: "https://pm.example.com", words: "that") == "[that](https://pm.example.com/tasks/51)")
        #expect(NoteLinkTarget(kind: .client, title: "Acme", detail: "", path: "/clients/acme-co").markdown(web: "https://pm.example.com") == "[Acme](https://pm.example.com/clients/acme-co)")
    }

    @Test func aLinkToANoteIsAnInlineLinkThatOpensTheNote() {
        let web = ["https://pm.example.com"]
        #expect(TaskLink.pmTarget(of: "https://pm.example.com/notes/4", webURLs: web) == .note(4))
        #expect(TaskLink.pmTarget(of: "seferpm://note/4", webURLs: web) == .note(4))
        #expect(TaskLink.pmTarget(of: "https://other.example.org/notes/4", webURLs: web) == nil)
        #expect(TaskLink.Target.note(4).webPath == "/notes/4")
        // Beside words it stays words; alone on a line it is still not a chip row.
        #expect(TaskLink.onlyTasks(in: "[Plan](https://pm.example.com/notes/4)", webURLs: web) == nil)
        #expect(TaskLink.opening(in: "see [Plan](https://pm.example.com/notes/4) here", webURLs: web, infos: [:]) == "see [Plan](seferpm://note/4) here")
    }

    // MARK: Triggers

    @Test func slashOpensTheBlocksOnAnEmptyLineAndAtAfterASpaceOrAtTheStart() {
        #expect(EditorTrigger.typed("/", in: "", at: 0) == .blocks)
        #expect(EditorTrigger.typed("/", in: "one\n\ntwo", at: 4) == .blocks)
        #expect(EditorTrigger.typed("/", in: "  ", at: 2) == .blocks)
        #expect(EditorTrigger.typed("/", in: "and/or", at: 3) == nil)
        #expect(EditorTrigger.typed("/", in: "a b", at: 1) == nil)
        #expect(EditorTrigger.typed("@", in: "", at: 0) == .link)
        #expect(EditorTrigger.typed("@", in: "hi ", at: 3) == .link)
        #expect(EditorTrigger.typed("@", in: "hi\n", at: 3) == .link)
        #expect(EditorTrigger.typed("@", in: "me", at: 2) == nil)
        #expect(EditorTrigger.typed("x", in: "", at: 0) == nil)
    }

    // MARK: Diff

    @Test func aDiffShowsOnlyTheLinesThatDiffer() {
        #expect(LineDiff.changes(from: "a\nb\nc", to: "a\nb\nc").isEmpty)
        #expect(LineDiff.changes(from: "a  \nb", to: "a\nb").isEmpty)
        let changes = LineDiff.changes(from: "intro\nold line\nkeep\ngone\nend", to: "intro\nnew line\nkeep\nend\nextra")
        #expect(changes == [
            .init(kind: .removed, text: "old line"), .init(kind: .added, text: "new line"),
            .init(kind: .removed, text: "gone"), .init(kind: .added, text: "extra"),
        ])
        #expect(LineDiff.changes(from: "", to: "x\ny") == [.init(kind: .removed, text: ""), .init(kind: .added, text: "x"), .init(kind: .added, text: "y")])
    }

    @Test func aDiffTooBigToCompareShowsEverythingAsChanged() {
        let old = (0..<1100).map { "old \($0)" }.joined(separator: "\n")
        let new = (0..<1100).map { "new \($0)" }.joined(separator: "\n")
        let changes = LineDiff.changes(from: old, to: new)
        #expect(changes.count == 2200 && changes.first?.kind == .removed && changes.last?.kind == .added)
    }

    // MARK: Decoding

    @Test func aNoteCarriesItsCheckProgressAndTheOriginalOfAConflictCopy() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let plain = try decoder.decode(PMNote.self, from: Data(#"{"id":1,"path":"A.md","title":"A","version":1,"checks":null}"#.utf8))
        #expect(plain.checks == nil && plain.conflictOf == nil)
        let note = try decoder.decode(PMNote.self, from: Data(#"{"id":2,"path":"A (conflict 2026-12-20).md","title":"A","version":3,"conflict_copy":true,"checks":{"done":3,"total":5},"conflict_of":{"id":1,"path":"A.md","title":"A","content":"pm text","version":2}}"#.utf8))
        #expect(note.checks?.text == "3 of 5 done")
        #expect(note.conflictOf?.id == 1 && note.conflictOf?.content == "pm text")
        let body = String(decoding: try JSONEncoder().encode(NoteResolveBody(keep: "copy")), as: UTF8.self)
        #expect(body == #"{"keep":"copy"}"#)
    }
}
