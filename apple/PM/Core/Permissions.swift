import Foundation
import Observation
import UserNotifications
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// What the system says about one permission pm uses.
nonisolated enum PermissionState: Equatable, Sendable {
    case allowed
    /// Refused (or switched off) in the system's settings: only the person can turn it on there.
    case denied
    /// Not asked yet, so the system's own prompt can still be shown.
    case notAsked
}

/// A permission pm uses on this device, with what it is for. Settings → Permissions lists the ones the device has.
nonisolated enum AppPermission: String, CaseIterable, Identifiable, Sendable {
    case notifications, accessibility, microphone, systemAudio
    var id: String { rawValue }

    var title: String {
        switch self {
        case .notifications: "Notifications"
        case .accessibility: "Accessibility"
        case .microphone: "Microphone"
        case .systemAudio: "System audio"
        }
    }

    var detail: String {
        switch self {
        case .notifications: "Tell you when something needs you."
        case .accessibility: "Read the text you have selected in another app, for New task."
        case .microphone: "Call Transcription: your side of a call."
        case .systemAudio: "Call Transcription: everyone else on a call."
        }
    }

    /// The permissions this device has: the selection and call recording are the Mac's alone.
    static var available: [AppPermission] {
        #if os(macOS)
        allCases
        #else
        [.notifications]
        #endif
    }
}

/// The state of each permission, read again while Settings → Permissions is on screen (people change them in System Settings and come back).
@MainActor @Observable
final class PermissionsModel {
    static let shared = PermissionsModel()

    private(set) var states: [AppPermission: PermissionState] = [:]
    #if os(macOS)
    /// Accessibility cannot be told apart from "not asked": the first Allow shows macOS's prompt, and after it the person is sent to System Settings.
    private var askedAccessibility = false
    #endif

    func state(_ permission: AppPermission) -> PermissionState { states[permission] ?? .notAsked }

    func refresh() async {
        var next: [AppPermission: PermissionState] = [:]
        for permission in AppPermission.available { next[permission] = await read(permission) }
        if next != states { states = next }
    }

    /// Shows the system's prompt when it has not been asked, and otherwise takes the person to the switch.
    func allow(_ permission: AppPermission) async {
        switch state(permission) {
        case .allowed: break
        case .denied: openSettings(permission)
        case .notAsked: await ask(permission)
        }
        await refresh()
    }

    private func read(_ permission: AppPermission) async -> PermissionState {
        switch permission {
        case .notifications:
            switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
            case .notDetermined: return .notAsked
            case .denied: return .denied
            default: return .allowed
            }
        #if os(macOS)
        case .accessibility:
            if SelectedText.hasAccess { return .allowed }
            return askedAccessibility ? .denied : .notAsked
        case .microphone: return Self.map(CTPermission.microphone)
        case .systemAudio: return Self.map(CTPermission.systemAudio)
        #else
        default: return .notAsked
        #endif
        }
    }

    #if os(macOS)
    private static func map(_ permission: CTPermission) -> PermissionState {
        switch permission {
        case .granted: .allowed
        case .denied: .denied
        case .notAsked: .notAsked
        }
    }
    #endif

    private func ask(_ permission: AppPermission) async {
        switch permission {
        case .notifications:
            _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        #if os(macOS)
        case .accessibility:
            askedAccessibility = true
            _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
        case .microphone:
            _ = await CTPermission.requestMicrophone()
        case .systemAudio:
            _ = await CTPermission.requestSystemAudio()
        #else
        default: break
        #endif
        }
        #if os(macOS)
        CallTranscription.shared.refresh()
        #endif
    }

    func openSettings(_ permission: AppPermission) {
        #if os(macOS)
        let anchor: String
        switch permission {
        case .notifications: anchor = "com.apple.Notifications-Settings.extension"
        case .accessibility: anchor = "com.apple.preference.security?Privacy_Accessibility"
        case .microphone: anchor = "com.apple.preference.security?Privacy_Microphone"
        case .systemAudio: anchor = "com.apple.preference.security?Privacy_ScreenCapture"
        }
        if let url = URL(string: "x-apple.systempreferences:\(anchor)") { NSWorkspace.shared.open(url) }
        #else
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        #endif
    }
}
