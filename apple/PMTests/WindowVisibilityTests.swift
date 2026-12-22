#if os(macOS)
import AppKit
import Testing
@testable import PM

@MainActor
struct WindowVisibilityTests {
    @Test func itSaysWhetherItsWindowCanBeSeenAsItJoinsOneAndWhenThatChanges() async throws {
        let view = WindowVisibilityView()
        var said: [Bool] = []
        view.changed = { said.append($0) }
        // Never shown, so it cannot be seen.
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 100, height: 100), styleMask: [.titled], backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        window.contentView?.addSubview(view)
        try await Task.sleep(for: .milliseconds(50))
        #expect(said == [false])
        NotificationCenter.default.post(name: NSWindow.didChangeOcclusionStateNotification, object: window)
        #expect(said == [false, false])
        view.removeFromSuperview()
    }
}
#endif
