import Foundation
import SDCPower
import Testing
@testable import PM

/// Notifications (SDC-81): the pieces of the Apple client that are plain logic. The API's answers are decoded in ContractTests.
struct NotificationTests {
    private func settings(_ json: String) throws -> NotificationSettings {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(NotificationSettings.self, from: Data(json.utf8))
    }

    private let sample = """
    {"channel":"both","events":{"review_requested":false,"pr_update":true,"agent":true},"digest":true,"digest_time":"07:30","quiet_hours":true,
     "quiet_start":"21:00","quiet_end":"07:00","channels":["neither","push","email","both"],
     "event_types":[{"key":"review_requested","label":"Review requested","description":"x"}],"email":"me@example.com","timezone":"UTC",
     "devices":[{"id":1,"platform":"ios","environment":"sandbox","label":"iPhone","last_seen_at":null}],
     "email_available":true,"push_available":true,"agent_online":false,"delivery_error":"SMTP is down","last_digest_on":null}
    """

    @Test func theChoicesDecodeAndEachEventIsFoundByTheServersName() throws {
        let found = try settings(sample)
        #expect(found.wantsPush && found.wantsEmail)
        #expect(!found.isOn("review_requested") && found.isOn("pr_update") && found.isOn("agent") && !found.isOn("overdue"))
        #expect(found.devices.first?.label == "iPhone" && found.deliveryError == "SMTP is down")
        #expect(NotificationSettings.camel("review_requested") == "reviewRequested" && NotificationSettings.camel("agent") == "agent")
    }

    @Test func skipsForAProjectAreReadByProjectIdAndSentAsAReplacement() throws {
        let found = try settings(sample.replacingOccurrences(of: #""digest":true"#, with: #""project_skips":{"12":["mention","agent"],"7":[]},"project_event_types":[{"key":"mention","label":"Mentions","description":"x"}],"digest":true"#))
        #expect(found.skipped(for: 12) == ["mention", "agent"] && found.skipped(for: 3).isEmpty)
        #expect(found.skippedProjectIds == [12])
        #expect(found.projectEventTypes?.first?.key == "mention")
        // An older server says nothing about them.
        let older = try settings(sample)
        #expect(older.skippedProjectIds.isEmpty && older.projectEventTypes == nil)
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        #expect(String(decoding: try encoder.encode(NotificationSettingsChange(projectSkips: ["12": ["mention"]])), as: UTF8.self) == #"{"project_skips":{"12":["mention"]}}"#)
    }

    @Test func eachChannelSaysWhetherItPushesOrEmails() throws {
        var found = try settings(sample)
        for (channel, push, email) in [("push", true, false), ("email", false, true), ("both", true, true), ("neither", false, false)] {
            found.channel = channel
            #expect(found.wantsPush == push && found.wantsEmail == email, "\(channel)")
        }
    }

    @Test func quietHoursAndTheDigestAreSummedUpInTheLocalClock() throws {
        var found = try settings(sample)
        let us = Locale(identifier: "en_US")
        #expect(found.quietSummary(locale: us) == "Quiet 9 PM to 7 AM")
        #expect(found.digestSummary(locale: us) == "Digest at 7:30 AM")
        found.quietHours = false
        found.digest = false
        #expect(found.quietSummary(locale: us) == "Quiet hours are off" && found.digestSummary(locale: us) == "No digest")
    }

    @Test func aSettingsChangeSendsOnlyWhatChanged() throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        encoder.outputFormatting = [.sortedKeys]
        let body = NotificationSettingsChange(events: ["review_requested": false], quietStart: "22:00")
        #expect(String(decoding: try encoder.encode(body), as: UTF8.self) == #"{"events":{"review_requested":false},"quiet_start":"22:00"}"#)
    }

    @Test func theDeviceTokenIsSentAsHexWithTheEnvironmentItBelongsTo() throws {
        #expect(PushToken.hex(Data([0x00, 0xab, 0x0f, 0xff])) == "00ab0fff")
        #expect(PushToken.hex(Data()) == "")
        #if DEBUG
        #expect(PushToken.environment == "sandbox")
        #else
        #expect(PushToken.environment == "production")
        #endif
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let body = try encoder.encode(DeviceRegistration(token: "ab", environment: "sandbox", label: "iPhone", badge: true))
        #expect(try #require(JSONSerialization.jsonObject(with: body) as? NSDictionary) == ["token": "ab", "environment": "sandbox", "label": "iPhone", "badge": true])
    }

    @Test func theIconIsBadgedWithTheNumberUntilChosenOtherwise() throws {
        let name = "badge-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        #expect(AppBadge.isOn(defaults) && AppBadge.showsNumber(defaults))
        defaults.set(false, forKey: AppBadge.key)
        defaults.set(false, forKey: AppBadge.numberKey)
        #expect(!AppBadge.isOn(defaults) && !AppBadge.showsNumber(defaults))
        #expect(AppBadge.dockLabel(count: 3, on: true, number: true) == "3")
        #expect(AppBadge.dockLabel(count: 3, on: true, number: false) == "•")
        #expect(AppBadge.dockLabel(count: 0, on: true, number: false) == nil)
        #expect(AppBadge.dockLabel(count: 3, on: false, number: true) == nil)
        #expect(AppBadge.iconCount(count: 3, on: true) == 3 && AppBadge.iconCount(count: 3, on: false) == 0)
    }

    @Test func aNotificationsAddressLeadsToAPageOfTheAppOrAnotherAddress() {
        #expect(NotificationLink.target("/tasks/12") == .task(12))
        #expect(NotificationLink.target("/tasks") == .route(.tasks))
        #expect(NotificationLink.target("/upcoming") == .route(.upcoming))
        #expect(NotificationLink.target("/connections/sources") == .route(.sources))
        #expect(NotificationLink.target("/connections/accounts") == .route(.sources))
        #expect(NotificationLink.target("/sources") == .route(.sources))
        #expect(NotificationLink.target("/accounts") == .route(.sources))
        // Pages folded into others (SDC-281).
        #expect(NotificationLink.target("/review") == .route(.week))
        #expect(NotificationLink.target("/workflows/start-of-week") == .route(.week))
        #expect(NotificationLink.target("/week") == .route(.week))
        #expect(NotificationLink.target("/wrapup") == .route(.today))
        #expect(NotificationLink.target("/") == .route(.today))
        #expect(NotificationLink.target("/settings/notifications") == .settings)
        #expect(NotificationLink.target("https://github.com/acme/site/pull/12") == .external(URL(string: "https://github.com/acme/site/pull/12")!))
        #expect(NotificationLink.target("/nowhere") == nil)
        #expect(NotificationLink.target(nil) == nil && NotificationLink.target("  ") == nil)
    }

    @Test func theInboxAndADigestDecode() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let inbox = try decoder.decode(NotificationInbox.self, from: Data(#"{"notifications":[{"id":3,"kind":"agent","title":"Agent finished: Hero","body":null,"url":"/tasks/4","task_id":4,"client_id":null,"project_id":null,"created_at":"2026-12-12T10:00:00.000Z","unseen":false}],"unseen":0,"seen_id":3,"latest_id":3}"#.utf8))
        #expect(inbox.notifications.first?.taskId == 4 && NotificationLink.target(inbox.notifications.first?.url) == .task(4))
        let digest = try decoder.decode(DigestPreview.self, from: Data(#"{"empty":true,"title":"Your day","summary":"","body":"Nothing planned, overdue or waiting on you.","sections":[],"counts":{}}"#.utf8))
        #expect(digest.empty && digest.title == "Your day")
        let test = try decoder.decode(NotificationTestResult.self, from: Data(#"{"email":"sent","push":"sent to 1 device"}"#.utf8))
        #expect(test.push == "sent to 1 device")
    }

    @Test func theMacCollectsItsNotificationsFromTheServerAndAsksOftenerWhileAWindowIsOpen() throws {
        #expect(LocalPolling.pace.interval(in: Conditions()) == .seconds(30) && LocalPolling.pace.interval(in: Conditions(visible: false)) == .seconds(60))
        #expect(LocalPolling.pace.interval(in: Conditions(visible: false, lowPower: true)) == .seconds(120))
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let claim = try decoder.decode(LocalClaim.self, from: Data(#"{"notifications":[{"id":7,"kind":"agent","title":"Agent is waiting on you: Hero","body":"1 request for you in Hero.","url":"/tasks/4"}]}"#.utf8))
        let item = try #require(claim.notifications.first)
        #expect(item.title == "Agent is waiting on you: Hero" && item.url == "/tasks/4")
        // What a click gets back is what a push carries, so the same code opens it.
        #expect(item.userInfo == ["url": "/tasks/4", "notification_id": "7"])
        #expect(NotificationLink.target(item.userInfo["url"]) == .task(4))
        let empty = try decoder.decode(LocalClaim.self, from: Data(#"{"notifications":[]}"#.utf8))
        #expect(empty.notifications.isEmpty)
    }

    /// A tap that launches the app arrives before the window exists, so it is held and opened once the window is up (SDC-111).
    @MainActor @Test func aTapThatLaunchedTheAppWaitsForTheWindow() {
        NotificationOpener.reset()
        defer { NotificationOpener.reset() }
        let router = AppRouter()
        router.route = .today
        NotificationOpener.receive("/upcoming", router: router)
        #expect(router.route == .today)
        NotificationOpener.windowReady(router: router)
        #expect(router.route == .upcoming)
        // With the window up, a tap opens straight away.
        NotificationOpener.receive("/tasks", router: router)
        #expect(router.route == .tasks)
        // Opening a page twice is not asked for again by a second window.
        router.route = .today
        NotificationOpener.windowReady(router: router)
        #expect(router.route == .today)
    }
}
