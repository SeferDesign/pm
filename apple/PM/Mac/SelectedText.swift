#if os(macOS)
import AppKit
import ApplicationServices

/// The text selected in the app in front, for the New task shortcut. It asks the app through Accessibility first (nothing
/// is copied), and for an app that does not answer it presses ⌘C and puts the clipboard back as it was. Without the
/// Accessibility permission it finds nothing, and the form simply opens empty.
@MainActor
enum SelectedText {
    private static var askedThisLaunch = false

    static var hasAccess: Bool { AXIsProcessTrusted() }

    /// Where macOS keeps the Accessibility switch pm needs.
    static let settingsURL = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!

    static func read() async -> String? {
        guard AXIsProcessTrusted() else {
            askForAccessOnce()
            return nil
        }
        if let text = viaAccessibility(), !text.isEmpty { return text }
        return await viaCopy()
    }

    /// macOS shows its own prompt, which is also what lists pm under Accessibility, so it is asked once a launch: a rebuilt or
    /// re-signed pm is a new app to macOS and has to be allowed again, but the shortcut never turns into nagging.
    private static func askForAccessOnce() {
        guard !askedThisLaunch else { return }
        askedThisLaunch = true
        _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
    }

    private static func viaAccessibility() -> String? {
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 0.5)
        var focused: CFTypeRef?
        guard AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focused) == .success, let focused,
              CFGetTypeID(focused) == AXUIElementGetTypeID() else { return nil }
        var selected: CFTypeRef?
        guard AXUIElementCopyAttributeValue(focused as! AXUIElement, kAXSelectedTextAttribute as CFString, &selected) == .success else { return nil }
        return selected as? String
    }

    private static func viaCopy() async -> String? {
        let pasteboard = NSPasteboard.general
        let before = pasteboard.pasteboardItems?.map { item in
            Dictionary(uniqueKeysWithValues: item.types.compactMap { type in item.data(forType: type).map { (type, $0) } })
        } ?? []
        let count = pasteboard.changeCount

        // A private event source, so the Control and Option still held down for the shortcut are not part of the ⌘C.
        let source = CGEventSource(stateID: .privateState)
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: 8, keyDown: down) // C
            event?.flags = .maskCommand
            event?.post(tap: .cghidEventTap)
        }
        var copied: String?
        for _ in 0..<15 {
            try? await Task.sleep(for: .milliseconds(20))
            if pasteboard.changeCount != count { copied = pasteboard.string(forType: .string); break }
        }
        guard pasteboard.changeCount != count else { return nil }

        pasteboard.clearContents()
        for stored in before {
            let item = NSPasteboardItem()
            for (type, data) in stored { item.setData(data, forType: type) }
            pasteboard.writeObjects([item])
        }
        return copied
    }
}
#endif
