#if os(macOS)
import AppKit
import Carbon.HIToolbox
import Observation

/// What a global shortcut does.
enum ShortcutAction: String, CaseIterable, Identifiable {
    case launcher, newTask, decide, newTaskInApp, launcherInApp, syncInApp, recordInApp

    var id: String { rawValue }
    var title: String {
        switch self {
        case .launcher, .launcherInApp: "Open the launcher"
        case .newTask, .newTaskInApp: "New task"
        case .decide: "Open Decide"
        case .syncInApp: "Sync"
        case .recordInApp: "New recording"
        }
    }
    /// The title with where it works, for a message that has to tell two shortcuts apart.
    var scopedTitle: String { isGlobal ? title : "\(title) in pm" }
    var defaultShortcut: KeyShortcut {
        switch self {
        case .launcher: .launcher
        case .newTask: .newTask
        case .decide: .decide
        case .newTaskInApp: .newTaskInApp
        case .launcherInApp: .launcherInApp
        case .syncInApp: .syncInApp
        case .recordInApp: .recordInApp
        }
    }
    /// A global shortcut works while another app is in front; an in-pm one is a menu item's, and only works while pm is.
    var isGlobal: Bool { self == .launcher || self == .newTask || self == .decide }
    fileprivate var hotKeyID: UInt32 {
        switch self {
        case .launcher: 1
        case .newTask: 2
        case .newTaskInApp: 3
        case .launcherInApp: 4
        case .syncInApp: 5
        case .recordInApp: 6
        case .decide: 7
        }
    }
}

/// The shortcuts and the choices behind them: the launcher opens with Control-Option-Space, a new task with Control-Option-N and Decide
/// with Control-Option-D from any app (global); inside pm, New task is Command-N, New recording Command-Shift-N, the launcher Command-K and Sync Command-R (menu
/// shortcuts). Settings changes
/// any of them, and a shortcut can also be turned off.
@MainActor
@Observable
final class ShortcutSettings {
    static let shared = ShortcutSettings()

    /// A shortcut that is turned off is simply missing.
    private(set) var shortcuts: [ShortcutAction: KeyShortcut] = [:]
    private let defaults = UserDefaults.standard

    private init() {
        for action in ShortcutAction.allCases { shortcuts[action] = stored(action) }
    }

    func shortcut(_ action: ShortcutAction) -> KeyShortcut? { shortcuts[action] }

    /// Changes (or, with nil, turns off) a shortcut. Returns what went wrong, or nil when it took effect.
    @discardableResult
    func set(_ shortcut: KeyShortcut?, for action: ShortcutAction) -> String? {
        if let shortcut {
            guard shortcut.isUsable else { return "Hold Control, Option or Command with the key." }
            if let other = ShortcutAction.allCases.first(where: { $0 != action && self.shortcut($0) == shortcut }) {
                return "\(shortcut.display) already opens “\(other.scopedTitle.lowercased())”."
            }
        }
        let before = self.shortcut(action)
        shortcuts[action] = shortcut
        guard HotKey.register(shortcut, for: action) else {
            shortcuts[action] = before
            HotKey.register(before, for: action)
            return "\(shortcut?.display ?? "That shortcut") is already used by the system or another app."
        }
        defaults.set(shortcut.flatMap { try? JSONEncoder().encode($0) } ?? Data(), forKey: key(action))
        return nil
    }

    func reset(_ action: ShortcutAction) -> String? { set(action.defaultShortcut, for: action) }

    /// Registers what is stored. A saved shortcut the system now refuses falls back to the default rather than leaving you without.
    func registerAll() {
        for action in ShortcutAction.allCases where !HotKey.register(shortcut(action), for: action) {
            if shortcut(action) != action.defaultShortcut { _ = set(action.defaultShortcut, for: action) }
        }
    }

    /// While a shortcut is being recorded the current ones must not fire.
    func suspend() { for action in ShortcutAction.allCases { HotKey.register(nil, for: action) } }
    func resume() { registerAll() }

    private func key(_ action: ShortcutAction) -> String { "shortcut.\(action.rawValue)" }

    /// Nothing stored: the default. Stored but empty: turned off.
    private func stored(_ action: ShortcutAction) -> KeyShortcut? {
        guard let data = defaults.data(forKey: key(action)) else { return action.defaultShortcut }
        return try? JSONDecoder().decode(KeyShortcut.self, from: data)
    }
}

/// The Decide shortcut: brings pm forward with Decision mode open over Needs Me, or closes it when it is already in front.
@MainActor
enum DecideShortcut {
    static func toggle() {
        let session = Shared.session
        if session.deciding, NSApp.isActive, let key = NSApp.keyWindow, !(key is NSPanel) {
            session.deciding = false
            return
        }
        // Signed out there is only the sign-in page; Decide must not be left waiting to pop up after it.
        if !session.needsSignIn {
            Shared.router.show(.attention)
            session.deciding = true
        }
        MainWindow.show()
    }
}

enum HotKey {
    nonisolated(unsafe) private static var references: [ShortcutAction: EventHotKeyRef] = [:]
    nonisolated(unsafe) private static var handler: EventHandlerRef?

    /// Listens for the shortcut (or, with nil, stops listening). False when the system refuses it.
    @discardableResult
    static func register(_ shortcut: KeyShortcut?, for action: ShortcutAction) -> Bool {
        installHandler()
        if let reference = references.removeValue(forKey: action) { UnregisterEventHotKey(reference) }
        // The in-app shortcut is the menu's; there is nothing to register with the system.
        guard action.isGlobal, let shortcut else { return true }
        var modifiers = 0
        if shortcut.modifiers.contains(.control) { modifiers |= controlKey }
        if shortcut.modifiers.contains(.option) { modifiers |= optionKey }
        if shortcut.modifiers.contains(.shift) { modifiers |= shiftKey }
        if shortcut.modifiers.contains(.command) { modifiers |= cmdKey }
        var reference: EventHotKeyRef?
        let identifier = EventHotKeyID(signature: OSType(0x706D4C4B), id: action.hotKeyID) // "pmLK"
        let status = RegisterEventHotKey(UInt32(shortcut.keyCode), UInt32(modifiers), identifier, GetApplicationEventTarget(), 0, &reference)
        guard status == noErr, let reference else { return false }
        references[action] = reference
        return true
    }

    private static func installHandler() {
        guard handler == nil else { return }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
            var identifier = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &identifier)
            let id = identifier.id
            DispatchQueue.main.async {
                switch ShortcutAction.allCases.first(where: { $0.hotKeyID == id }) {
                case .launcher: LauncherPanel.shared.toggle()
                case .newTask: NewTaskPanel.shared.summon()
                case .decide: DecideShortcut.toggle()
                case .newTaskInApp, .launcherInApp, .syncInApp, .recordInApp, nil: break
                }
            }
            return noErr
        }, 1, &spec, nil, &handler)
    }
}
#endif
