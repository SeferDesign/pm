import SwiftUI

@main
struct PMApp: App {
    @State private var session = Shared.session
    @State private var router = Shared.router

    #if os(macOS)
    init() {
        HotKey.registerLauncher()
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
            CommandGroup(after: .newItem) {
                Button("Open Launcher") { LauncherPanel.shared.toggle() }.keyboardShortcut(.space, modifiers: [.control, .option])
            }
            CommandMenu("Go") {
                ForEach(Array(Route.allCases.prefix(7).enumerated()), id: \.element) { index, route in
                    Button(route.title) { router.show(route) }.keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: .command)
                }
            }
        }

        MenuBarExtra("pm", systemImage: "checklist") {
            Button("Open Launcher") { LauncherPanel.shared.toggle() }
            Button("Open pm") { MainWindow.show() }
            Divider()
            Button("Plan my day") { router.openPlan(kind: "day", date: Day.today()); MainWindow.show() }
            Button("Sync") { Task { await session.sync() } }
            Divider()
            SettingsLink { Text("Settings…") }
            Button("Quit pm") { NSApp.terminate(nil) }.keyboardShortcut("q")
        }

        Settings {
            SettingsView().environment(session)
        }
    }
    #else
    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(router)
        }
    }
    #endif
}
