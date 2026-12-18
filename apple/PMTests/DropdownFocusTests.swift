#if os(macOS)
import AppKit
import SwiftUI
import Testing
@testable import PM

/// The Mac's dropdown list: the search field has the cursor as soon as it opens, and a click on the control that opened it closes it.
struct DropdownFocusTests {
    private struct Host: View {
        @State var open = false
        var body: some View {
            Button("Open") { open = true }
                .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { open = true } }
                .dropdown(isPresented: $open) { SearchField().frame(width: 280, height: 80) }
        }
    }

    private struct SearchField: View {
        @State private var query = ""
        var body: some View { TextField("Search", text: $query).textFieldStyle(.plain) }
    }

    @MainActor @Test func theSearchFieldTakesTheCursorWhenTheListOpens() async throws {
        let hosting = NSHostingView(rootView: Host())
        let window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 300, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        NSApp.activate()
        window.makeKeyAndOrderFront(nil)
        for _ in 0..<40 where !NSApp.windows.contains(where: { $0 is DropdownPanel }) { try await Task.sleep(for: .milliseconds(100)) }
        try await Task.sleep(for: .milliseconds(500))
        let panel = try #require(NSApp.windows.compactMap { $0 as? DropdownPanel }.first, "no panel; windows: \(NSApp.windows.map { String(describing: type(of: $0)) }), children \(String(describing: window.childWindows))")
        #expect((panel.firstResponder as? NSTextView)?.isFieldEditor == true, "first responder: \(String(describing: panel.firstResponder))")
        window.orderOut(nil)
        panel.orderOut(nil)
    }
}
#endif
