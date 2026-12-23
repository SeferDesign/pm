import Foundation
import Observation
import UserNotifications
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Opens what a notification points at: a page of the app, or another address in the browser.
@MainActor
enum NotificationOpener {
    /// Whether the main window has appeared yet. A tap that launches the app is delivered while it is still starting, before there is
    /// a window to show anything in, so it waits in `pending` until `windowReady()`.
    private(set) static var isReady = false
    private static var pending: [String?] = []

    /// A tap on a notification: opens what it points at now, or once the window is up if the app was only just launched.
    static func receive(_ url: String?, router: AppRouter = Shared.router) {
        if isReady { open(url, router: router) } else { pending.append(url) }
    }

    /// The main window is on screen: opens the notification that launched the app, if one did.
    static func windowReady(router: AppRouter = Shared.router) {
        isReady = true
        let waiting = pending
        pending = []
        for url in waiting { open(url, router: router) }
    }

    /// Forgets that the window has appeared (for tests).
    static func reset() {
        isReady = false
        pending = []
    }

    static func open(_ url: String?, router: AppRouter = Shared.router) {
        guard let target = NotificationLink.target(url) else { return }
        switch target {
        case .task(let id): MainWindow.show(); router.openTask(id)
        case .route(let route): MainWindow.show(); router.show(route)
        case .account(let id): MainWindow.show(); router.open(.account(id))
        case .source(let source): MainWindow.show(); router.open(.source(source))
        case .settings:
            #if os(macOS)
            MainWindow.show()
            #else
            router.showSettings = true
            #endif
        case .install(let origin):
            // A build for the iPhone; the Mac has nothing to install it on.
            #if !os(macOS)
            BuildUpdates.shared.remember(origin)
            BuildUpdates.shared.install()
            #endif
        case .external(let address):
            #if os(macOS)
            NSWorkspace.shared.open(address)
            #else
            UIApplication.shared.open(address)
            #endif
        }
    }
}

/// Keeps this iPhone or iPad known to the server as a place to push to, for as long as the person's channel is push or both, or its
/// icon is badged (`AppBadge`: the server then pushes the number alone). The Mac
/// never registers with APNs: while the app runs it collects its notifications from the server and shows them itself (`MacNotifications`).
@MainActor
@Observable
final class PushRegistration {
    static let shared = PushRegistration()

    private static let tokenKey = "pushToken"
    /// The token APNs last gave this device (kept so it can be taken back when the choice changes or the person signs out).
    private(set) var token: String? = UserDefaults.standard.string(forKey: PushRegistration.tokenKey)
    /// The system's answer to "may pm notify you?": `nil` until asked.
    private(set) var allowed: Bool?

    /// Reads this person's choices and brings this device in line: registers it (asking iOS's permission first) for push or both,
    /// or for a badged icon, and takes it back otherwise. The Mac only asks its permission, for push. Does nothing while signed out.
    func refresh(session: AppSession, settings: NotificationSettings? = nil) async {
        guard !session.needsSignIn else { return }
        var found = settings
        if found == nil { found = try? await session.get("/notifications/settings") }
        guard let found else { return }
        #if os(macOS)
        let wanted = found.wantsPush
        #else
        let wanted = found.wantsPush || AppBadge.isOn()
        #endif
        if wanted {
            await register()
        } else {
            await forget(session: session)
        }
    }

    private func register() async {
        let center = UNUserNotificationCenter.current()
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        allowed = granted
        #if !os(macOS)
        // A token is asked for on every launch: APNs hands out the same one until it changes, and the server learns the device is still here.
        if granted { UIApplication.shared.registerForRemoteNotifications() }
        #endif
    }

    #if !os(macOS)

    /// APNs gave the app its token: tell the server.
    func received(_ data: Data, session: AppSession) async {
        let hex = PushToken.hex(data)
        do {
            let _: APIClient.Empty = try await session.client().send("POST", "/notifications/devices", body: DeviceRegistration(token: hex, environment: PushToken.environment, label: Platform.deviceName, badge: AppBadge.isOn()))
            token = hex
            UserDefaults.standard.set(hex, forKey: Self.tokenKey)
        } catch {
            // Not signed in, or the server is away: the next launch tries again.
        }
    }
    #endif

    /// Tells the server to stop pushing to this device. Used when the choice changes and before signing out.
    func forget(session: AppSession) async {
        guard let token else { return }
        #if !os(macOS)
        // A device the server no longer knows (404) is already forgotten; any other failure is tried again next time.
        do {
            try await session.client().delete("/notifications/devices/\(APIClient.segment(token))")
        } catch APIError.server(404, _) {
        } catch {
            return
        }
        self.token = nil
        UserDefaults.standard.removeObject(forKey: Self.tokenKey)
        #endif
    }

    private static func permits(_ status: UNAuthorizationStatus) -> Bool {
        #if os(macOS)
        status == .authorized || status == .provisional
        #else
        status == .authorized || status == .provisional || status == .ephemeral
        #endif
    }

    /// Whether the system currently lets pm notify (`false` once denied in Settings), for the Settings screen to explain.
    func refreshAuthorization() async {
        let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        allowed = status == .notDetermined ? nil : Self.permits(status)
    }
}

#if !os(macOS)
/// Where an iPhone or iPad hears from APNs: the device token, a push that arrives while pm is open (shown as a banner), and a tap on one.
final class PMPhoneDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    /// Gives each scene `PMSceneDelegate`, and runs the Home Screen action pm was launched with (one chosen while it runs goes there).
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if let item = options.shortcutItem { QuickAction.perform(item) }
        let configuration = UISceneConfiguration(name: connectingSceneSession.configuration.name, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = PMSceneDelegate.self
        return configuration
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in await PushRegistration.shared.received(deviceToken, session: Shared.session) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // The simulator, a build without the push capability, or no network: nothing to do until the next launch.
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    /// A tap on a notification. iOS calls this on a background queue and, when the tap launched the app, it comes before the window
    /// exists. The address is taken out of the (non-Sendable) response here, and everything else happens on the main actor: that is
    /// also where the completion handler must be called, because UIKit's own work after it (the app snapshot and state restoration)
    /// asserts it is on the main thread, which an `async` version of this method would not give it (SDC-111).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping @Sendable () -> Void) {
        let url = response.notification.request.content.userInfo["url"] as? String
        Task { @MainActor in
            NotificationOpener.receive(url)
            completionHandler()
        }
    }
}
#endif

#if os(macOS)
/// The Mac's notifications: while pm is running (it lives in the menu bar when its window is closed) it asks the server every so
/// often for what is due on the push channel and shows each as a macOS notification from pm. Each is handed out once, so nothing
/// is shown twice; a tap opens what it points at.
@MainActor
enum MacNotifications {
    private static var started = false

    static func start() {
        guard !started else { return }
        started = true
        Task { @MainActor in
            while !Task.isCancelled {
                await collect()
                let seconds = LocalPolling.interval(windowVisible: PMAppDelegate.hasWindowOnScreen)
                // Some slack lets macOS wake the processor once for several things.
                try? await Task.sleep(for: .seconds(seconds), tolerance: .seconds(seconds / 5))
            }
        }
    }

    /// Shows what is due. Nothing is collected while pm is not allowed to notify (it would be lost), or while signed out.
    static func collect(session: AppSession = Shared.session) async {
        guard !session.needsSignIn, session.api != nil else { return }
        await PushRegistration.shared.refreshAuthorization()
        guard PushRegistration.shared.allowed == true else { return }
        guard let claim: LocalClaim = try? await session.client().send("POST", "/notifications/local/claim") else { return }
        for item in claim.notifications { await show(item) }
    }

    static func show(_ item: LocalNotification) async {
        let content = UNMutableNotificationContent()
        content.title = item.title
        if let body = item.body, !body.isEmpty { content.body = body }
        content.sound = .default
        content.userInfo = item.userInfo
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "pm-\(item.id.map(String.init) ?? UUID().uuidString)", content: content, trigger: nil))
    }
}
#endif
