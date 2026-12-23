#if os(macOS)
import AppKit
import Testing
@testable import PM

struct CommentSubmitTests {
    /// ⌘↩ sends what is in the box the cursor is in, and only there (SDC-331). The window is never shown.
    @Test @MainActor func commandReturnSubmitsOnlyFromTheFocusedText() throws {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 100), styleMask: [.titled], backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        let textView = PasteTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 100))
        textView.writesMarkdown = true
        var sent = 0
        textView.onSubmit = { sent += 1 }
        window.contentView?.addSubview(textView)
        func press(_ flags: NSEvent.ModifierFlags) throws -> Bool {
            let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: window.windowNumber,
                                                      context: nil, characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36))
            return textView.performKeyEquivalent(with: event)
        }

        _ = try press(.command)
        #expect(sent == 0)
        #expect(window.makeFirstResponder(textView))
        #expect(try press(.command))
        #expect(sent == 1)
        _ = try press([])
        #expect(sent == 1)
    }
}
#endif
