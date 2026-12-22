#if os(macOS)
import Foundation
import Observation
import UserNotifications

/// Watches your calendar while the app runs (the menu bar keeps it running with the window closed) and, when a meeting with a
/// video call is about to start, posts a notification offering to record it. Choosing it opens the Record sheet with the meeting's
/// title and its most likely client or project filled in, for you to check.
@MainActor @Observable
final class MeetingSuggester: NSObject, UNUserNotificationCenterDelegate {
    static let shared = MeetingSuggester()

    /// Whether macOS lets pm post notifications (nil until asked).
    private(set) var notifications: UNAuthorizationStatus?
    private var meetings: [CalendarMeeting] = []
    private var fetched: Date?
    private var loop: Task<Void, Never>?
    private var checking = false
    /// Meetings already suggested, oldest first, kept so a relaunch does not suggest one again.
    private var handled: [String]

    private static let handledKey = "callTranscription.suggested"
    private static let category = "meeting-suggestion"
    private static let record = "record-meeting"
    /// The calendar is read this often (a new invitation shows up within it); the clock is checked every `tick`.
    private static let refresh: TimeInterval = 5 * 60
    private static let tick: Duration = .seconds(20)

    private override init() {
        handled = UserDefaults.standard.stringArray(forKey: Self.handledKey) ?? []
        super.init()
    }

    /// Starts watching (once). Call it as the app launches.
    func start() {
        guard loop == nil else { return }
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let action = UNNotificationAction(identifier: Self.record, title: "Record", options: [.foreground])
        center.setNotificationCategories([UNNotificationCategory(identifier: Self.category, actions: [action], intentIdentifiers: [])])
        loop = Task { [weak self] in
            while !Task.isCancelled {
                await self?.check()
                try? await Task.sleep(for: Self.tick, tolerance: .seconds(5))
            }
        }
    }

    /// Reads whether notifications are allowed, and asks the first time (when suggesting is on).
    func refreshNotifications(ask: Bool) async {
        let center = UNUserNotificationCenter.current()
        var status = await center.notificationSettings().authorizationStatus
        if status == .notDetermined, ask {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            status = await center.notificationSettings().authorizationStatus
        }
        notifications = status
    }

    private func markHandled(_ key: String) {
        handled = Array((handled + [key]).suffix(100))
        UserDefaults.standard.set(handled, forKey: Self.handledKey)
    }

    // MARK: Checking the calendar

    private func check() async {
        let model = CallTranscription.shared
        let session = Shared.session
        guard model.suggestMeetings, model.isReady, !model.recorder.isRecording, !session.needsSignIn, !checking else { return }
        checking = true
        defer { checking = false }
        if fetched.map({ Date().timeIntervalSince($0) > Self.refresh }) ?? true {
            // Asked only here, so a Mac that never gets a call suggestion never asks for notifications.
            await refreshNotifications(ask: true)
            guard let found: CalendarMeetings = try? await session.get("/calendar/meetings", query: ["ahead": "120", "behind": "15"]) else { return }
            meetings = found.meetings
            fetched = Date()
        }
        let now = Date()
        guard let next = MeetingTiming.due(meetings, now: now, lead: Double(model.suggestLead) * 60, handled: Set(handled)).first else { return }
        markHandled(next.key)
        await post(next, place: await place(for: next), now: Date())
    }

    /// The names first, then the model on this Mac when they say nothing clear. `name` is the place as the notification says it.
    private func place(for meeting: CalendarMeeting) async -> (place: MeetingPlace, name: String)? {
        let session = Shared.session
        async let loadedClients = try? session.get("/clients") as [Client]
        async let loadedProjects = try? session.get("/projects") as [Project]
        let clients = await loadedClients ?? []
        let projects = await loadedProjects ?? []
        var chosen = MeetingMatcher.place(for: meeting, clients: clients, projects: projects)
        if chosen == nil { chosen = await MeetingPlaceModel.place(for: meeting, clients: clients, projects: projects) }
        guard let found = chosen else { return nil }
        let names = [clients.first { $0.slug == found.client }?.name, projects.first { $0.id == found.project }?.name]
        return (found, names.compactMap { $0 }.joined(separator: " · "))
    }

    // MARK: The notification

    private func post(_ meeting: CalendarMeeting, place: (place: MeetingPlace, name: String)?, now: Date) async {
        guard notifications == .authorized || notifications == .provisional else { return }
        let content = UNMutableNotificationContent()
        content.title = meeting.title
        content.subtitle = "\(MeetingTiming.phrase(meeting, now: now)) · \(meeting.provider)"
        content.body = place.map { "Record it? \($0.place.reason). Suggested place for the note: \($0.name)." } ?? "Record it, with a note and transcript?"
        content.sound = .default
        content.categoryIdentifier = Self.category
        content.userInfo = Self.userInfo(meeting, place: place?.place)
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "meeting-\(meeting.key)", content: content, trigger: nil))
    }

    private static func userInfo(_ meeting: CalendarMeeting, place: MeetingPlace?) -> [AnyHashable: Any] {
        var info: [AnyHashable: Any] = ["key": meeting.key, "title": meeting.title, "url": meeting.videoUrl, "provider": meeting.provider]
        let names = meeting.attendees.map { $0.name.flatMap { $0.isEmpty ? nil : $0 } ?? $0.email }
        if !names.isEmpty { info["attendees"] = names }
        if let client = place?.client { info["client"] = client }
        if let project = place?.project { info["project"] = project }
        if let reason = place?.reason { info["reason"] = reason }
        return info
    }

    /// What a notification carries, to open the Record sheet from.
    nonisolated struct Choice: Sendable {
        var key: String
        var title: String
        var url: String?
        var provider: String?
        var client: String?
        var project: Int?
        var reason: String?
        var attendees: [String]

        init(_ info: [AnyHashable: Any]) {
            key = info["key"] as? String ?? ""
            title = info["title"] as? String ?? "Meeting"
            url = info["url"] as? String
            provider = info["provider"] as? String
            client = info["client"] as? String
            project = info["project"] as? Int
            reason = info["reason"] as? String
            attendees = info["attendees"] as? [String] ?? []
        }
    }

    /// The Record sheet for a notification's meeting.
    private func open(_ choice: Choice) {
        guard !CallTranscription.shared.recorder.isRecording else { return }
        var request = CTRecordRequest()
        request.title = choice.title
        request.event = CTRecordRequest.Event(key: choice.key, url: choice.url, provider: choice.provider)
        request.suggestedClient = choice.client
        request.suggestedProject = choice.project
        request.suggestionReason = choice.reason
        request.attendees = choice.attendees
        CallTranscription.shared.recordRequest = request
        MainWindow.show()
    }

    // The delegate's methods are called off the main actor.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard response.notification.request.content.categoryIdentifier == "meeting-suggestion",
              response.actionIdentifier == "record-meeting" || response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let choice = Choice(response.notification.request.content.userInfo)
        await MainActor.run { open(choice) }
    }
}
#endif
