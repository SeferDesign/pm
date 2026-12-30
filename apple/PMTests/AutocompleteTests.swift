import Foundation
import Testing
@testable import PM

@MainActor
struct AutocompleteTests {
    private let at = AutocompleteTrigger(character: "@")
    private let hash = AutocompleteTrigger(character: "#")
    private let slash = AutocompleteTrigger(character: "/", place: .emptyLine)
    private let command = AutocompleteTrigger(character: "/", place: .textStart, spaces: false)

    /// What is looked for with the cursor at `|`.
    private func query(_ marked: String, _ triggers: [AutocompleteTrigger]) -> String? {
        let caret = (marked as NSString).range(of: "|").location
        return AutocompleteToken.at(caret, in: marked.replacingOccurrences(of: "|", with: ""), triggers: triggers)?.query
    }

    @Test func aTriggerStartsAWordAnywhereInTheText() {
        #expect(query("@|", [at]) == "")
        #expect(query("Look at @checkout fail|", [at]) == "checkout fail")
        #expect(query("See #acme| before Friday", [hash]) == "acme")
        #expect(query("one\n(#web|", [hash]) == "web")
        #expect(query("me@example.com|", [at]) == nil)
        #expect(query("see @ noon|", [at]) == nil)
        #expect(query("@one\ntwo|", [at]) == nil)
        #expect(query("@a  |", [at]) == nil)
        #expect(query("@ai #web|", [at, hash]) == "web")
    }

    @Test func aHeadingIsNotALink() {
        #expect(query("#|", [hash]) == "")
        #expect(query("# Plan|", [hash]) == nil)
        #expect(query("## |", [hash]) == nil)
        #expect(query("#web|", [hash]) == "web")
        #expect(query("see #|", [hash]) == "")
    }

    @Test func slashKeepsToItsPlace() {
        #expect(query("/|", [slash]) == "")
        #expect(query("one\n  /tab|", [slash]) == "tab")
        #expect(query("and/or|", [slash]) == nil)
        #expect(query("/|b", [slash]) == nil)
        #expect(query("/cli|", [command]) == "cli")
        #expect(query("/clickup 12|", [command]) == nil)
        #expect(query("a /cli|", [command]) == nil)
    }

    private final class Words: AutocompleteSource {
        let triggers = [AutocompleteTrigger(character: "#")]
        func items(for token: AutocompleteToken) -> [AutocompleteItem] {
            ["Acme", "Atlas"].filter { $0.lowercased().hasPrefix(token.query.lowercased()) }
                .map { AutocompleteItem(id: $0, title: $0, icon: "users", insert: $0) }
        }
    }

    @Test func escapeClosesTheListForThatTriggerOnly() {
        let list = Autocomplete([Words()])
        list.update(text: "see #a", caret: 6)
        #expect(list.items.map(\.title) == ["Acme", "Atlas"])
        list.dismiss()
        list.update(text: "see #at", caret: 7)
        #expect(!list.isOpen)
        list.update(text: "see #at #a", caret: 10)
        #expect(list.isOpen)
        // Typed again where it was: it is asked for again.
        list.update(text: "see ", caret: 4)
        list.update(text: "see #", caret: 5)
        #expect(list.isOpen)
    }

    @Test func choosingSaysWhatToReplace() {
        let list = Autocomplete([Words()])
        list.update(text: "see #a now", caret: 6)
        list.move(5)
        let chosen = list.choose()
        #expect(chosen?.item.title == "Atlas")
        #expect(chosen?.range == NSRange(location: 4, length: 2))
        #expect(!list.isOpen)
    }

    @Test func aReferenceIsWrittenAsItsAddress() {
        let task = ChatReference(kind: .task, number: 51, title: "Fix [the] login")
        #expect(task.address(web: "https://pm.example.com/") == "https://pm.example.com/tasks/51")
        #expect(task.address(web: nil) == "seferpm://task/51")
        #expect(task.markdown(web: "https://pm.example.com") == "[Fix \\[the\\] login](https://pm.example.com/tasks/51)")
        #expect(ChatReference(kind: .client, number: 1, title: "Acme", slug: "acme").address(web: "https://pm.example.com") == "https://pm.example.com/clients/acme")
    }
}
