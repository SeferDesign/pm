import Foundation
import Testing
@testable import PM

@MainActor
struct LauncherKeysTests {
    private func model() -> LauncherModel {
        let model = LauncherModel()
        model.reset()
        return model
    }

    @Test func tabGoesToTheFirstLineThenTheNextAndShiftTabBackToTheField() {
        let model = model()
        #expect(model.items.count > 2)
        #expect(!model.listMode)
        model.tab(back: false)
        #expect(model.listMode)
        #expect(model.selection == model.items[0].id)
        model.tab(back: false)
        #expect(model.selection == model.items[1].id)
        model.tab(back: true)
        #expect(model.selection == model.items[0].id)
        #expect(model.listMode)
        model.tab(back: true)
        #expect(!model.listMode)
    }

    @Test func typingLeavesTheListAndTabStartsAtTheFirstLineAgain() {
        let model = model()
        model.tab(back: false)
        model.tab(back: false)
        model.query = "plan"
        #expect(!model.listMode)
        model.tab(back: false)
        #expect(model.selection == model.items.first?.id)
    }

    @Test func theFirstNineLinesAreNumberedAsTheyAreDrawn() {
        let model = model()
        #expect(model.item(numbered: 1)?.id == model.items.first?.id)
        #expect(model.item(numbered: 2)?.id == model.items[1].id)
        #expect(model.item(numbered: 0) == nil)
        #expect(model.item(numbered: 10) == nil)
        #expect(model.number(of: model.items[0]) == 1)
        #expect(model.number(of: model.items[8]) == 9)
        #expect(model.number(of: model.items[9]) == nil)
    }

    @Test func aSectionsLinesStayTogether() {
        let model = model()
        var closed: Set<String> = []
        var last: String?
        for item in model.items {
            if item.section != last {
                #expect(!closed.contains(item.section))
                if let last { closed.insert(last) }
                last = item.section
            }
        }
    }
}
