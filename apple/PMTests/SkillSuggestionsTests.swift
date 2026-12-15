import Foundation
import Testing
@testable import PM

struct SkillSuggestionsTests {
    private let skills = [
        AgentSkill(name: "simplify", description: "Review changed code for reuse"),
        AgentSkill(name: "figma:figma-use", description: "Use Figma"),
        AgentSkill(name: "pm", description: "Talk to pm, the task manager"),
        AgentSkill(name: "code-review", description: "Review the diff"),
        AgentSkill(name: "loop", description: "Run a prompt on an interval"),
    ]

    private func names(_ query: String, limit: Int = 8) -> [String] {
        SkillSuggestions.matches(skills, query: query, limit: limit).map(\.name)
    }

    @Test func aSkillIsBeingTypedAfterASlashAtTheStartOrAfterWhitespaceAndNowhereElse() {
        #expect(SkillSuggestions.query(in: "/sim") == "sim")
        #expect(SkillSuggestions.query(in: "/") == "")
        #expect(SkillSuggestions.query(in: "then run /figma:fi") == "figma:fi")
        #expect(SkillSuggestions.query(in: "one\n/pm") == "pm")
        #expect(SkillSuggestions.query(in: "/simplify now") == nil)
        #expect(SkillSuggestions.query(in: "see src/app") == nil)
        #expect(SkillSuggestions.query(in: "https://example.com") == nil)
        #expect(SkillSuggestions.query(in: "") == nil)
    }

    @Test func skillsAreMatchedByTheStartOfTheirNameFirstThenByWhatTheyHold() {
        #expect(names("") == ["code-review", "figma:figma-use", "loop", "pm", "simplify"])
        #expect(names("s") == ["simplify", "figma:figma-use"])
        #expect(names("FIG") == ["figma:figma-use"])
        #expect(names("figma-u") == ["figma:figma-use"])
        #expect(names("review") == ["code-review", "simplify"])
        #expect(names("nothing").isEmpty)
        #expect(names("", limit: 2) == ["code-review", "figma:figma-use"])
    }

    @Test func choosingASkillPutsItsNameWhereTheSlashWasAndASpaceAfter() {
        let simplify = AgentSkill(name: "simplify")
        #expect(SkillSuggestions.applying(simplify, to: "please /sim") == "please /simplify ")
        #expect(SkillSuggestions.applying(simplify, to: "/") == "/simplify ")
        // From the menu, with no slash being typed: added to the end, after a space when the text needs one.
        #expect(SkillSuggestions.applying(simplify, to: "") == "/simplify ")
        #expect(SkillSuggestions.applying(simplify, to: "then") == "then /simplify ")
        #expect(SkillSuggestions.applying(simplify, to: "then ") == "then /simplify ")
        #expect(SkillSuggestions.applying(simplify, to: "see src/app") == "see src/app /simplify ")
    }

    @Test func theSkillsTheAgentListedDecode() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let listed = try decoder.decode(AgentSkills.self, from: Data(##"{"skills":[{"name":"pm","description":"Talk to pm"},{"name":"bare","description":""}]}"##.utf8))
        #expect(listed.skills.map(\.name) == ["pm", "bare"])
    }

    @Test func recentSkillsAreTheListedOnesNewestFirstAndARunMovesToTheFront() throws {
        let decoder = JSONDecoder()
        var listed = try decoder.decode(AgentSkills.self, from: Data(##"{"skills":[{"name":"pm"},{"name":"simplify"},{"name":"loop"}],"recent":["simplify","gone","pm"]}"##.utf8))
        #expect(listed.recentSkills.map(\.name) == ["simplify", "pm"])
        listed.ran("loop")
        listed.ran("pm")
        #expect(listed.recentSkills.map(\.name) == ["pm", "loop", "simplify"])
        // An older API says nothing about recent ones.
        let older = try decoder.decode(AgentSkills.self, from: Data(##"{"skills":[{"name":"pm"}]}"##.utf8))
        #expect(older.recentSkills.isEmpty)
    }
}
