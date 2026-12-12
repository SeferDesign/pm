import SwiftUI

@main
struct PMApp: App {
    @State private var session = Shared.session
    @State private var router = Shared.router
    #if os(macOS)
    @NSApplicationDelegateAdaptor(PMAppDelegate.self) private var appDelegate
    @State private var shortcuts = ShortcutSettings.shared
    @AppStorage("menuBarIcon") private var menuBarIcon = true
    #endif

    #if os(macOS)
    init() {
        ShortcutSettings.shared.registerAll()
        // Offers to record a meeting with a video call as it starts (needs the menu bar app to be running, not its window).
        Task { @MainActor in MeetingSuggester.shared.start() }
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(router)
                .frame(minWidth: 900, minHeight: 560)
        }
        // A seferpm:// link goes to the open window instead of making a new one.
        .handlesExternalEvents(matching: ["*"])
        .defaultSize(width: 1280, height: 800)
        .windowToolbarStyle(.unified(showsTitle: false))
        .commands {
            // New task takes File's ⌘N from New Window (the one window is the app; a seferpm:// link goes to it).
            CommandGroup(replacing: .newItem) {
                menuButton("New Task…", .newTaskInApp) { Shared.router.startNewTask() }
                // Call Transcription: the Record sheet (set up in Settings first; nothing while a recording is going).
                menuButton("New Recording…", .recordInApp) {
                    guard !CallTranscription.shared.recorder.isRecording else { return }
                    CallTranscription.shared.recordRequest = CTRecordRequest()
                    MainWindow.show()
                }
                menuButton("Open Launcher", .launcherInApp) { LauncherPanel.shared.toggle() }
                Divider()
                menuButton("Sync", .syncInApp) { Task { await Shared.session.sync() } }
            }
            CommandMenu("Go") {
                ForEach(Array(Route.allCases.prefix(8).enumerated()), id: \.element) { index, route in
                    Button(route.title) { router.show(route) }.keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: .command)
                }
                Divider()
                // On the Plan page and Upcoming's calendar: back to today, from any day, week or month.
                Button("Jump to Today") { router.jumpToToday() }.keyboardShortcut("t", modifiers: .command)
            }
        }

        MenuBarExtra(isInserted: $menuBarIcon) {
            MenuBarTasks().environment(session).environment(router)
            Button("Start Next Task") { Task { await session.startNextTask() } }
                .disabled(NextTask.pick(session.todayTasks) == nil)
            Button("Plan My Day") { router.openPlan(kind: "day", date: Day.today()); MainWindow.show() }
            Button("Search…") { LauncherPanel.shared.toggle() }
            Button("New Task…") { NewTaskPanel.shared.show() }
            Button("Open pm") { MainWindow.show() }
            Divider()
            if CallTranscription.shared.recorder.isRecording {
                Button(CallTranscription.shared.recorder.isPaused ? "Resume recording" : "Pause recording") {
                    if CallTranscription.shared.recorder.isPaused { CallTranscription.shared.resumeMeeting() } else { CallTranscription.shared.pauseMeeting() }
                }
                Button("Stop recording") { CallTranscription.shared.stopMeeting() }
            } else {
                Button("Start recording a meeting…") {
                    CallTranscription.shared.recordRequest = CTRecordRequest()
                    MainWindow.show()
                }
            }
            Button("Sync") { Task { await session.sync() } }
            Divider()
            SettingsLink { Text("Settings…") }
            Button("Quit pm") { NSApp.terminate(nil) }.keyboardShortcut("q")
        } label: {
            MenuBarLabel().environment(session)
        }

        Settings {
            SettingsView().environment(session).environment(router)
        }
    }

    /// A menu item that shows the shortcut you chose (a global shortcut itself is `HotKey`'s).
    @ViewBuilder private func menuButton(_ title: String, _ action: ShortcutAction, run: @escaping () -> Void) -> some View {
        let shortcut = shortcuts.shortcut(action)
        if let shortcut, let key = shortcut.menuKey {
            Button(title, action: run).keyboardShortcut(KeyEquivalent(key), modifiers: Self.eventModifiers(shortcut))
        } else {
            Button(title, action: run)
        }
    }

    private static func eventModifiers(_ shortcut: KeyShortcut) -> EventModifiers {
        var modifiers: EventModifiers = []
        if shortcut.modifiers.contains(.control) { modifiers.insert(.control) }
        if shortcut.modifiers.contains(.option) { modifiers.insert(.option) }
        if shortcut.modifiers.contains(.shift) { modifiers.insert(.shift) }
        if shortcut.modifiers.contains(.command) { modifiers.insert(.command) }
        return modifiers
    }
    #else
    // Where an iPhone or iPad hears from APNs (its device token, and a push that arrives or is tapped).
    @UIApplicationDelegateAdaptor(PMPhoneDelegate.self) private var phoneDelegate

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(router)
        }
    }
    #endif
}
