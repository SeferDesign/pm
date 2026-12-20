import Foundation
import Testing
@testable import PM

struct CommentDraftTests {
    private let research = "The AI finished researching this task. Here is what it found:\n\n---\n\n## Use **Postgres**\n\nIt has [better JSON](https://example.com) support.\n\n---\n\n_Start a reply with `/ai` to ask the AI more._"

    @Test func theAIsLeadInAndReplyHintAreNotPartOfATaskMadeFromItsComment() {
        #expect(CommentDraft.text(research) == "## Use **Postgres**\n\nIt has [better JSON](https://example.com) support.")
        // A mention the source put before it (GitHub's @login) is lead-in too.
        #expect(CommentDraft.text("@dana The AI replied:\n\n---\n\nYes.\n\n---\n\n_Start a reply with `/ai` to ask the AI more._") == "Yes.")
        #expect(CommentDraft.text("  Please look at the cache.  ") == "Please look at the cache.")
    }

    @Test func theTitleIsTheFirstLineWithoutItsMarkdownCutAtAWord() {
        let draft = CommentDraft.make(from: research)
        #expect(draft.title == "Use Postgres")
        #expect(draft.details == "## Use **Postgres**\n\nIt has [better JSON](https://example.com) support.")
        #expect(CommentDraft.make(from: "- [ ] Rename the `config` file\n- Other").title == "Rename the config file")
        let long = CommentDraft.make(from: String(repeating: "word ", count: 40) + "end").title
        #expect(long.count <= 101 && long.hasSuffix("…"))
        #expect(CommentDraft.make(from: "   ").title.isEmpty)
    }

    @Test func theAIsCommentIsShownWithoutItsLeadInButKeepsItsReplyHint() {
        #expect(CommentDraft.withoutLeadIn("@rob\n\n" + research) == "## Use **Postgres**\n\nIt has [better JSON](https://example.com) support.\n\n---\n\n_Start a reply with `/ai` to ask the AI more._")
        #expect(CommentDraft.withoutLeadIn("Looks fine to me.") == "Looks fine to me.")
        let design = "The AI finished the design work on this task. Here is what it made:\n\n---\n\nA [frame](https://doop.example/c/1).\n\n---\n\n_Start a reply with `/ai` to ask the AI more._"
        #expect(CommentDraft.text("@rob\n\n" + design) == "A [frame](https://doop.example/c/1).")
    }
}
