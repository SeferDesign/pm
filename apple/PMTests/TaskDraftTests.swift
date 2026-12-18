import Foundation
import Testing
@testable import PM

struct TaskDraftTests {
    private func defaults() -> UserDefaults {
        let suite = "TaskDraftTests-\(UUID().uuidString)"
        let store = UserDefaults(suiteName: suite)!
        store.removePersistentDomain(forName: suite)
        return store
    }

    @Test func anAbandonedFormIsKeptAsItWasAndReadBack() {
        let store = defaults()
        let draft = TaskDraft(title: "Fix the cache", details: "It is stale after a sync.", client: "acme", project: 7, destination: "github:repo:1",
                              assignToMe: false, due: Date(timeIntervalSince1970: 1_800_000_000), estimate: 45, openPr: true, autoMerge: false)
        TaskDraft.save(draft, to: store)
        #expect(TaskDraft.read(from: store) == draft)
    }

    @Test func onlyATitleOrDescriptionIsWorthKeeping() {
        let store = defaults()
        TaskDraft.save(TaskDraft(title: "Fix"), to: store)
        #expect(TaskDraft.read(from: store)?.title == "Fix")
        TaskDraft.save(TaskDraft(title: "  ", details: "\n", estimate: 15), to: store)
        #expect(TaskDraft.read(from: store) == nil)
        #expect(TaskDraft(details: "- one").hasText)
    }

    @Test func aTaskThatWasMadeClearsTheDraft() {
        let store = defaults()
        TaskDraft.save(TaskDraft(title: "Fix"), to: store)
        TaskDraft.clear(in: store)
        #expect(TaskDraft.read(from: store) == nil)
    }

    @Test func anUnreadableDraftIsIgnored() {
        let store = defaults()
        store.set(Data("{not json".utf8), forKey: TaskDraft.key)
        #expect(TaskDraft.read(from: store) == nil)
    }
}
