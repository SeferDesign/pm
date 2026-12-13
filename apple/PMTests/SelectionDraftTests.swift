#if canImport(AppKit)
import AppKit
#endif
import Foundation
import Testing
@testable import PM

struct SelectionDraftTests {
    @Test func aShortSelectionIsTheTitle() {
        let draft = SelectionDraft.make(from: "  Call Dana\nabout the invoice  ")
        #expect(draft == .init(title: "Call Dana about the invoice", details: "", needsTitle: false))
    }

    @Test func tenWordsIsStillATitle() {
        let ten = "one two three four five six seven eight nine ten"
        #expect(SelectionDraft.make(from: ten).title == ten)
        #expect(SelectionDraft.make(from: ten + " eleven") == .init(title: "", details: ten + " eleven", needsTitle: true))
    }

    @Test func aLongSelectionKeepsItsFormattingAsTheDescription() {
        let text = "Hi Rob,\n\nCould you move the launch to Friday?\nThe client wants to review the copy first."
        let draft = SelectionDraft.make(from: text)
        #expect(draft.details == text)
        #expect(draft.title.isEmpty && draft.needsTitle)
    }

    @Test func nothingSelectedIsAnEmptyForm() {
        #expect(SelectionDraft.make(from: " \n ") == .init())
    }

    @Test func theFallbackTitleIsTheFirstSentenceCutShort() {
        #expect(SelectionDraft.fallbackTitle(for: "Move the launch to Friday. The client wants to review the copy first.") == "Move the launch to Friday")
        #expect(SelectionDraft.fallbackTitle(for: "one two three four five six seven eight nine ten eleven") == "one two three four five six seven eight…")
        #expect(SelectionDraft.fallbackTitle(for: "First line\nsecond line") == "First line")
    }

    @Test func aModelAnswerIsTidiedIntoATitle() {
        #expect(SelectionDraft.clean("\"Move the launch to Friday.\"\nBecause…") == "Move the launch to Friday")
        #expect(SelectionDraft.clean("**Title: nothing**") == "Title: nothing")
    }
}

#if os(macOS)
struct ToastPanelTests {
    @Test @MainActor func aToastShowsWithoutTakingFocus() {
        let panel = ToastPanel.shared
        panel.show(.success, "Task created", action: BannerAction(label: "Open") {})
        #expect(panel.isVisible)
        #expect(!panel.canBecomeKey)
        #expect(panel.frame.width > 100 && panel.frame.height > 40)
        panel.orderOut(nil)
    }
}
#endif

struct PermissionListTests {
    @Test func everyDeviceListsNotificationsFirstAndOnlyTheMacHasTheRest() {
        #expect(AppPermission.available.first == .notifications)
        #if os(macOS)
        #expect(Set(AppPermission.available) == Set(AppPermission.allCases))
        #else
        #expect(AppPermission.available == [.notifications])
        #endif
    }

    @Test func everyPermissionSaysWhatItIsFor() {
        for permission in AppPermission.allCases { #expect(!permission.title.isEmpty && permission.detail.hasSuffix(".")) }
    }
}
