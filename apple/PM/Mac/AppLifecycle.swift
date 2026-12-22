#if os(macOS)
import AppKit
import UserNotifications

/// Keeps a recording from being lost to a quit: asking to quit while a meeting records asks first, then stops it (what was recorded is
/// kept and transcribed at the next launch, or straight away if pm stays open), instead of killing it mid-file. A restart to install
/// a new build (`make install-mac`, `make run`) is a quit too, and `kill` or `pkill` (SIGTERM, SIGHUP) is turned into one.
@MainActor
final class PMAppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private var signalSources: [DispatchSourceSignal] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        routeTerminationSignalsThroughQuit()
        // With the window closed (menu bar only) the launcher and panels still follow the chosen appearance.
        AppearanceMode.applyStored()
        AppIconChoice.applyStored()
        DiagnosticsCollector.shared.start()
        // Notifications pm tells you about (docs/notifications.md): shown by this app while it runs, also while it is in front, and a click opens them.
        UNUserNotificationCenter.current().delegate = self
        MacNotifications.start()
        // The menu bar item, the sidebar's counts and the agent light, window or not. An open window hears of changes sooner (`RootView`).
        Task { @MainActor in
            while !Task.isCancelled {
                await Shared.session.loadOverview()
                try? await Task.sleep(for: .seconds(60), tolerance: .seconds(10))
            }
        }
    }

    /// By default SIGTERM ends the process on the spot, with no quit and so no question. Handled here it asks to quit like ⌘Q does, so
    /// a script or a person running `pkill PM` cannot cut a recording off. (SIGKILL cannot be caught, and is not meant to be.)
    private func routeTerminationSignalsThroughQuit() {
        for number in [SIGTERM, SIGHUP] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { NSApp.terminate(nil) }
            source.resume()
            signalSources.append(source)
        }
    }

    /// A window of pm's (not a floating panel) that can be seen: open, and not covered, minimized or on a sleeping display.
    static var hasWindowOnScreen: Bool {
        NSApp.windows.contains { $0.isVisible && $0.styleMask.contains(.titled) && !($0 is NSPanel) && $0.occlusionState.contains(.visible) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    /// A click on a notification; when it launched the app it waits for the window (`NotificationOpener`). The completion handler is
    /// called on the main actor, as UIKit and AppKit expect (an `async` version called it from a background thread, SDC-111).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping @Sendable () -> Void) {
        let url = response.notification.request.content.userInfo["url"] as? String
        Task { @MainActor in
            NotificationOpener.receive(url)
            completionHandler()
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let model = CallTranscription.shared
        guard model.recorder.isRecording else { return .terminateNow }
        // Logging out or shutting down is not up to a dialog: stop and let it go.
        if !Self.isSystemShutdown {
            let alert = NSAlert()
            alert.messageText = "pm is recording a meeting"
            alert.informativeText = "If you quit or restart pm now the recording stops. What has been recorded is kept and transcribed."
            alert.addButton(withTitle: "Keep Recording")
            alert.addButton(withTitle: "Stop and Quit")
            // The quit may have come from a script or another app: bring the question to the front.
            NSApp.activate(ignoringOtherApps: true)
            guard alert.runModal() == .alertSecondButtonReturn else { return .terminateCancel }
        }
        model.stopMeeting()
        // A recording that is not a meeting (the Settings test) has no job to stop it through.
        if model.recorder.isRecording { model.recorder.stop() }
        return .terminateNow
    }

    /// The quit came from the system shutting down, restarting or logging out (the Apple event says why).
    private static var isSystemShutdown: Bool {
        func code(_ text: String) -> OSType { text.utf8.reduce(0) { $0 << 8 | OSType($1) } }
        guard let reason = NSAppleEventManager.shared().currentAppleEvent?.attributeDescriptor(forKeyword: code("why?"))?.enumCodeValue else { return false }
        return [code("shut"), code("rest"), code("rlgo"), code("logo")].contains(reason)
    }
}
#endif
