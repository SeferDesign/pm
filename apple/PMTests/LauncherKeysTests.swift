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

    #if os(macOS)
    @Test func tabOnAnEmptyFieldStartsAChat() {
        let model = model()
        model.tab(back: false)
        #expect(model.chatting)
        #expect(model.chatID == nil)
        #expect(!model.listMode)
        model.endChat()
        #expect(!model.chatting)
    }
    #endif

    @Test func tabGoesToTheFirstLineThenTheNextAndShiftTabBackToTheField() {
        let model = model()
        model.query = "p"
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
        model.query = "p"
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

    @Test func commandReturnStartsAnAgentOnlyWhereThereIsATask() {
        let model = model()
        let task = PMTask(id: 1, title: "Move DNS", source: "linear", state: "open", focus: false)
        let line = LauncherItem(id: "task", section: "Tasks", title: task.title, subtitle: nil, icon: "circle", kind: .task(task))
        #expect(model.startsAgent(line))
        #expect(model.startsAgent(LauncherItem(id: "next", section: "Create", title: "Start next task", subtitle: nil, icon: "sparkles", kind: .command(.startNext))))
        #expect(!model.startsAgent(LauncherItem(id: "sync", section: "Commands", title: "Sync all sources", subtitle: nil, icon: "refresh-cw", kind: .command(.sync))))
    }
}
