import Foundation
import Testing
@testable import PM

struct KeyShortcutTests {
    @Test func defaultsAreShownTheWayMacOSPrintsThem() {
        #expect(KeyShortcut.launcher.display == "⌃⌥Space")
        #expect(KeyShortcut.newTask.display == "⌃⌥N")
        #expect(KeyShortcut.decide.display == "⌃⌥D")
        #expect(KeyShortcut.newTaskInApp.display == "⌘N")
        #expect(KeyShortcut.recordInApp.display == "⇧⌘N")
        #expect(KeyShortcut.recordInApp.menuKey == "n")
        #expect(KeyShortcut.launcherInApp.display == "⌘K")
        #expect(KeyShortcut.syncInApp.display == "⌘R")
        #expect(KeyShortcut(keyCode: 0, modifiers: [.command, .shift, .control, .option], label: "a").display == "⌃⌥⇧⌘A")
        #expect(KeyShortcut(keyCode: 122, modifiers: [.command], label: "").display == "⌘F1")
    }

    @Test func aShortcutNeedsControlOptionOrCommand() {
        #expect(KeyShortcut.launcher.isUsable)
        #expect(KeyShortcut(keyCode: 45, modifiers: [.command], label: "n").isUsable)
        #expect(!KeyShortcut(keyCode: 45, modifiers: [.shift], label: "n").isUsable)
        #expect(!KeyShortcut(keyCode: 45, modifiers: [], label: "n").isUsable)
        #expect(!KeyShortcut(keyCode: 53, modifiers: [.command], label: "").isUsable)
    }

    @Test func menusShowLettersDigitsAndSpace() {
        #expect(KeyShortcut.launcher.menuKey == " ")
        #expect(KeyShortcut.newTask.menuKey == "n")
        #expect(KeyShortcut.newTaskInApp.menuKey == "n")
        #expect(KeyShortcut.launcherInApp.menuKey == "k")
        #expect(KeyShortcut.syncInApp.menuKey == "r")
        #expect(KeyShortcut(keyCode: 122, modifiers: [.command], label: "").menuKey == nil)
    }

    @Test func aShortcutSurvivesBeingStored() throws {
        let data = try JSONEncoder().encode(KeyShortcut.newTask)
        #expect(try JSONDecoder().decode(KeyShortcut.self, from: data) == .newTask)
    }
}
