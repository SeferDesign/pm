import SwiftUI
import SeferUI
import SeferBrand

/// Starts PM, or on the Mac only an empty application when it is there to host unit tests (`AppEnvironment.isUnitTest`): no window, menu
/// bar icon, Dock icon or global shortcut, nothing that takes the keyboard, and none of what PM does as it starts.
@main
enum PMMain {
    static func main() {
        #if os(macOS)
        if AppEnvironment.isUnitTest {
            NSApplication.shared.setActivationPolicy(.accessory)
            NSApplication.shared.run()
            return
        }
        #endif
        PMApp.main()
    }
}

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
        // One window is the app: no tabs to open a second one into (also not from View ▸ Show Tab Bar).
        NSWindow.allowsAutomaticWindowTabbing = false
        // Offers to record a meeting with a video call as it starts (needs the menu bar app to be running, not its window).
        Task { @MainActor in MeetingSuggester.shared.start() }
    }

    var body: some Scene {
        // One window, never a second window or tab: a `WindowGroup` makes a new one for each seferpm:// link (the one in a calendar event,
        // a notification), where a `Window` hands the link to the window that is open (or opens it again if it was closed).
        Window("pm", id: "main") {
            RootView()
                .environment(session)
                .environment(router)
                .appliesAppearance()
                .softFocus()
                .frame(minWidth: 900, minHeight: 560)
        }
        .defaultSize(width: 1280, height: 800)
        .windowToolbarStyle(.unified(showsTitle: false))
        .commands {
            // New task takes File's ⌘N from New Window (the one window is the app; a seferpm:// link goes to it).
            CommandGroup(replacing: .newItem) {
                Group {
                    menuButton("New Task…", .newTaskInApp, icon: "circle-plus") { Shared.router.startNewTask() }
                    // Call Transcription: the Record sheet (set up in Settings first; nothing while a recording is going).
                    menuButton("New Recording…", .recordInApp, icon: "mic") {
                        guard !CallTranscription.shared.recorder.isRecording else { return }
                        CallTranscription.shared.recordRequest = CTRecordRequest()
                        MainWindow.show()
                    }
                    menuButton("Open Launcher", .launcherInApp, icon: "search") { LauncherPanel.shared.toggle() }
                    Divider()
                    menuButton("Sync", .syncInApp, icon: "refresh-cw") { Task { await Shared.session.sync() } }
                }.menuIcons()
            }
            CommandGroup(replacing: .sidebar) { SidebarCommand() }
            CommandMenu("Format") { FormatCommands() }
            CommandMenu("Task") { TaskCommands().environment(session).environment(router) }
            CommandMenu("Go") {
                Group {
                    ForEach(Array(Route.sidebarOrder.prefix(9).enumerated()), id: \.element) { index, route in
                        Button(route.title, icon: route.icon) { router.show(route) }.keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: .command)
                    }
                    Divider()
                    ForEach(Route.unlisted + Route.settingsPages) { route in Button(route.title, icon: route.icon) { router.show(route) } }
                    Divider()
                    // On the Plan page and Upcoming's calendar: back to today, from any day, week or month.
                    Button("Jump to Today", icon: "calendar-check") { router.jumpToToday() }.keyboardShortcut("t", modifiers: .command)
                }.menuIcons()
            }
        }

        MenuBarExtra(isInserted: $menuBarIcon) {
            // Every item has an icon (a menu shows only the titles unless it is told to draw them too).
            Group {
                MenuBarTasks().environment(session).environment(router)
                Button("Start Next Task", icon: "rocket") { Task { await session.startNextTask() } }
                    .disabled(NextTask.pick(session.todayTasks) == nil)
                Button("Plan My Day", icon: "calendar-clock") { router.openPlan(kind: "day", date: Day.today()); MainWindow.show() }
                Button("Search…", icon: "search") { LauncherPanel.shared.toggle() }
                Button("New Task…", icon: "circle-plus") { NewTaskPanel.shared.show() }
                Button("Open pm", icon: "app-window") { MainWindow.show() }
                Divider()
                if CallTranscription.shared.recorder.isRecording {
                    if CallTranscription.shared.recorder.isPaused {
                        Button("Resume Recording", icon: "circle-dot") { CallTranscription.shared.resumeMeeting() }
                    } else {
                        Button("Pause Recording", icon: "circle-pause") { CallTranscription.shared.pauseMeeting() }
                    }
                    // Red while it is going: a recording is the one thing here you would not want to forget.
                    Button("Stop Recording", icon: "circle-x", tint: Theme.danger) { CallTranscription.shared.stopMeeting() }
                } else {
                    Button("Start Recording a Meeting…", icon: "mic") {
                        CallTranscription.shared.recordRequest = CTRecordRequest()
                        MainWindow.show()
                    }
                }
                Button("Sync", icon: "refresh-cw") { Task { await session.sync() } }
                Divider()
                SettingsLink { Label("Settings…", menuIcon: "settings") }
                Button("Quit pm", icon: "power") { NSApp.terminate(nil) }.keyboardShortcut("q")
            }
            .menuIcons()
            .brandTheme(.pm)
        } label: {
            MenuBarLabel().environment(session)
        }

        Settings {
            SettingsView().environment(session).environment(router).appliesAppearance().softFocus()
        }
    }

    /// A menu item that shows the shortcut you chose (a global shortcut itself is `HotKey`'s).
    @ViewBuilder private func menuButton(_ title: String, _ action: ShortcutAction, icon: String, run: @escaping () -> Void) -> some View {
        let shortcut = shortcuts.shortcut(action)
        if let shortcut, let key = shortcut.menuKey {
            Button(title, icon: icon, action: run).keyboardShortcut(KeyEquivalent(key), modifiers: Self.eventModifiers(shortcut))
        } else {
            Button(title, icon: icon, action: run)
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
                .appliesAppearance()
        }
    }
    #endif
}
