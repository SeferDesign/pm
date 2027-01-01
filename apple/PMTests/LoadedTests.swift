import SwiftUI
import Testing
@testable import PM

#if os(macOS)
/// Placed off every display and never made key, so nothing shows while the tests run.
private final class HiddenWindow: NSWindow {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}
#endif

@MainActor
struct LoadedTests {
    @MainActor private final class Seen {
        var value: Int?
        var reads = 0
    }

    private func show(_ view: some View) -> AnyObject {
        #if os(macOS)
        let window = HiddenWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 300), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: view)
        window.setFrameOrigin(NSPoint(x: -20000, y: -20000))
        window.orderFrontRegardless()
        #else
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first!
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        #endif
        return window
    }

    private func hide(_ window: AnyObject) {
        #if os(macOS)
        (window as? NSWindow)?.close()
        #else
        (window as? UIWindow)?.isHidden = true
        #endif
    }

    /// SDC-393: a read slower than the gap between changes (Needs Me on a phone, with agents reporting) must still reach the screen,
    /// and what is on it must keep up.
    @Test func aSlowReadLandsWhileTheDataKeepsChanging() async throws {
        let session = AppSession(connection: Connection(url: "http://127.0.0.1:1", token: "none"))
        let seen = Seen()
        let window = show(Loaded(load: { _ in
            let read = await MainActor.run { seen.reads += 1; return seen.reads }
            try await Task.sleep(for: .milliseconds(300))
            return read
        }) { value, _ in
            Text("\(value)").onChange(of: value, initial: true) { seen.value = value }
        }.environment(session))
        defer { hide(window) }

        // A change every 50 ms for two seconds, six times as often as a read takes.
        for _ in 0..<40 {
            try await Task.sleep(for: .milliseconds(50))
            session.didChangeData()
        }
        #expect((seen.value ?? 0) >= 2)

        // Once it is quiet, what is shown was read after the last change.
        try await Task.sleep(for: .seconds(1))
        #expect(seen.value == seen.reads)
    }
}
