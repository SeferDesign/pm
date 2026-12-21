#if os(macOS)
import AppKit
import SeferUI
import SwiftUI

/// Settings' control for one global shortcut: shows it, records a new one from the next key combination, and can turn it off or put
/// back the default.
struct ShortcutRecorder: View {
    var action: ShortcutAction
    private let settings = ShortcutSettings.shared
    @State private var recording = false
    @State private var monitor: Any?
    @State private var problem: String?

    var body: some View {
        let current = settings.shortcut(action)
        VStack(alignment: .trailing, spacing: 4) {
            HStack(spacing: 8) {
                Button(recording ? "Press the new shortcut…" : current?.display ?? "Not set") { recording ? stop() : start() }
                    .buttonStyle(.quiet).help("Click, then press the keys you want. Esc cancels.")
                if !recording {
                    if current != action.defaultShortcut { Button("Reset") { problem = settings.reset(action) }.buttonStyle(.quiet) }
                    if current != nil { Button("Turn off") { problem = settings.set(nil, for: action) }.buttonStyle(.quiet) }
                }
            }
            if let problem { Text(problem).font(Theme.small).foregroundStyle(Theme.danger) }
        }
        .onDisappear { stop() }
    }

    private func start() {
        problem = nil
        recording = true
        // The shortcuts in force must not fire while you press the new one.
        settings.suspend()
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            if event.keyCode == 53 { stop(); return nil }
            var modifiers: KeyShortcut.Modifiers = []
            if event.modifierFlags.contains(.control) { modifiers.insert(.control) }
            if event.modifierFlags.contains(.option) { modifiers.insert(.option) }
            if event.modifierFlags.contains(.shift) { modifiers.insert(.shift) }
            if event.modifierFlags.contains(.command) { modifiers.insert(.command) }
            let shortcut = KeyShortcut(keyCode: Int(event.keyCode), modifiers: modifiers, label: event.charactersIgnoringModifiers ?? "")
            stop()
            problem = settings.set(shortcut, for: action)
            return nil
        }
    }

    private func stop() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        if recording { recording = false; settings.resume() }
    }
}
#endif
