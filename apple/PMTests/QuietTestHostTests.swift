#if os(macOS)
import AppKit
import Testing
@testable import PM

/// The app that hosts these tests runs on the Mac of whoever is working, so it must stay out of their way and off their data.
struct QuietTestHostTests {
    @Test @MainActor func theHostAppStaysOutOfTheWayAndOffTheLiveServer() {
        #expect(AppEnvironment.isUnitTest)
        #expect(NSApp.activationPolicy() != .regular, "no Dock icon, nothing to bring forward")
        #expect(!NSApp.windows.contains { window in window.isVisible && window.title == "pm" }, "the main window is not opened")
        #expect(Shared.session.connection == Connection(url: Connection.defaultURL, token: Connection.defaultToken))
    }
}
#endif
