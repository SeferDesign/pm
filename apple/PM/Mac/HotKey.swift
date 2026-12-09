#if os(macOS)
import AppKit
import Carbon.HIToolbox

/// A global shortcut (works while another app is in front) that opens the launcher: Control-Option-Space.
final class HotKey {
    nonisolated(unsafe) private static var reference: EventHotKeyRef?
    nonisolated(unsafe) private static var handler: EventHandlerRef?

    @MainActor
    static func registerLauncher() {
        guard reference == nil else { return }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in
            DispatchQueue.main.async { LauncherPanel.shared.toggle() }
            return noErr
        }, 1, &spec, nil, &handler)
        let identifier = EventHotKeyID(signature: OSType(0x706D4C4B), id: 1) // "pmLK"
        RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | optionKey), identifier, GetApplicationEventTarget(), 0, &reference)
    }
}
#endif
