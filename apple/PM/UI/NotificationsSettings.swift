import SwiftUI
import SeferUI
import SeferBrand
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Settings → Notifications: how pm tells you (push, email, both or neither), about what, the morning digest, quiet hours, and what it
/// has told you lately. The server decides what is notable; this only holds this person's choices (docs/notifications.md).
struct NotificationsSection: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var settings: NotificationSettings?
    @State private var inbox: NotificationInbox?
    /// Ids that were unseen when this page opened, so they stay marked while it is on screen.
    @State private var fresh: Set<Int> = []
    @State private var problem: String?
    @State private var testResult: String?
    @State private var digest: DigestPreview?
    @State private var working = false
    /// Projects picked to skip things for that have nothing ticked yet, so their row stays until it has.
    @State private var addedProjects: Set<Int> = []
    private let push = PushRegistration.shared

    var body: some View {
        Group {
            if let settings {
                choices(settings)
                BadgeSection()
                events(settings)
                projectSkipsSection(settings)
                digestSection(settings)
                quietSection(settings)
                trySection(settings)
                recent
            } else {
                SettingsSection("Notifications") {
                    Text(problem ?? "Loading…").font(Theme.small).foregroundStyle(problem == nil ? Theme.secondary : Theme.danger)
                }
                // Kept on this device, so it can be changed whether or not the server answered.
                BadgeSection()
            }
        }
        .task(id: session.revision) { await load() }
        .task { await push.refreshAuthorization() }
    }

    // MARK: Choices

    @ViewBuilder private func choices(_ settings: NotificationSettings) -> some View {
        SettingsSection("Notifications") {
            LabeledContent("Tell me by") {
                RichMenuPicker(selection: Binding(get: { settings.channel }, set: { value in edit({ $0.channel = value }, NotificationSettingsChange(channel: value)) }),
                               options: settings.channels.map { .init($0, NotificationSettings.channelTitles[$0] ?? $0, mark: .symbol("bell")) })
            }
            Text("Nothing is sent until you choose. pm decides what is worth telling you; you choose how, and about what.").font(Theme.small).foregroundStyle(Theme.secondary)
            if settings.wantsEmail {
                note(settings.emailAvailable ? "Email goes to \(settings.email ?? "your address")." : "Email is not set up on the server (it needs SMTP), so none can be sent yet.", warn: !settings.emailAvailable)
            }
            if settings.wantsPush {
                #if os(macOS)
                note("On this Mac, pm shows them as notifications while it is running (it stays in the menu bar when its window is closed). iPhones and iPads get a push.")
                #endif
                if push.allowed == false {
                    #if os(macOS)
                    note("pm is not allowed to notify you. Turn it on under System Settings → Notifications → pm.", warn: true)
                    Button("Open System Settings") { if let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension") { NSWorkspace.shared.open(url) } }
                    #else
                    note("Notifications are turned off for pm in iOS Settings.", warn: true)
                    Button("Open Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } }
                    #endif
                }
                if !settings.pushAvailable { note("The server has no push key yet (APNS_KEY), so a push cannot reach an iPhone or iPad until it does. Email and a Mac do not need one.", warn: true) }
                if !settings.devices.isEmpty {
                    LabeledContent("Devices") {
                        VStack(alignment: .trailing, spacing: 2) {
                            ForEach(settings.devices) { device in
                                Text("\(device.label ?? device.platform) · \(device.environment)").font(Theme.small).foregroundStyle(Theme.secondary)
                            }
                        }
                    }
                } else if settings.pushAvailable {
                    note("No iPhone or iPad is registered yet. Open pm on one, signed in as you, with this on.")
                }
            }
            if let error = settings.deliveryError { note("The last delivery failed: \(error)", warn: true) }
        }
    }

    @ViewBuilder private func events(_ settings: NotificationSettings) -> some View {
        SettingsSection("Tell me when") {
            ForEach(settings.eventTypes) { type in
                Toggle(isOn: Binding(get: { settings.isOn(type.key) }, set: { on in
                    edit({ $0.events[NotificationSettings.camel(type.key)] = nil; $0.events[type.key] = on }, NotificationSettingsChange(events: [type.key: on]))
                })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(type.label)
                        Text(type.description).font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    /// Which kinds of notification to skip for a project (mentions on a noisy repository, say), the rest still being told.
    @ViewBuilder private func projectSkipsSection(_ settings: NotificationSettings) -> some View {
        let types = settings.projectEventTypes ?? []
        if !types.isEmpty {
            let shown = (Set(settings.skippedProjectIds).union(addedProjects)).sorted()
            let projects = session.projects
            SettingsSection("Skip for a project") {
                Text("Turn off some kinds of notification for one project and keep hearing about the rest.").font(Theme.small).foregroundStyle(Theme.secondary)
                ForEach(shown, id: \.self) { id in
                    let project = projects.first { $0.id == id }
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Circle().fill(Color(hex: project?.clientColor) ?? Theme.tertiary).frame(width: 9, height: 9)
                            Text(project?.name ?? "Project \(id)").font(Theme.body.weight(.medium)).lineLimit(1)
                            if let client = project?.clientName { Text(client).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                            Spacer(minLength: 0)
                            Button {
                                addedProjects.remove(id)
                                if !settings.skipped(for: id).isEmpty { editSkips(settings, id, []) }
                            } label: { Lucide("x", size: 14) }
                            .buttonStyle(.plain).accessibilityLabel("Stop skipping anything for \(project?.name ?? "this project")")
                        }
                        ForEach(types) { type in
                            Toggle(type.label, isOn: Binding(get: { settings.skipped(for: id).contains(type.key) }, set: { on in
                                var next = settings.skipped(for: id).filter { $0 != type.key }
                                if on { next.append(type.key) }
                                editSkips(settings, id, next)
                            }))
                        }
                    }
                    .padding(.vertical, 2)
                }
                if shown.isEmpty { Text("Nothing is skipped for any project.").font(Theme.small).foregroundStyle(Theme.secondary) }
                let options = projects.filter { !shown.contains($0.id) }
                if !options.isEmpty {
                    RichMenuPicker(selection: Binding<Int?>(get: { nil }, set: { if let id = $0 { addedProjects.insert(id) } }),
                                   options: options.map { .init(Int?.some($0.id), $0.name, detail: $0.clientName, mark: .color(Color(hex: $0.clientColor))) },
                                   placeholder: "Add a project…")
                }
            }
        }
    }

    @ViewBuilder private func digestSection(_ settings: NotificationSettings) -> some View {
        SettingsSection("Daily digest") {
            Toggle("Send a digest each morning", isOn: Binding(get: { settings.digest }, set: { on in edit({ $0.digest = on }, NotificationSettingsChange(digest: on)) }))
            if settings.digest {
                LabeledContent("Send at") {
                    DatePicker("", selection: timeBinding(settings.digestTime) { value in edit({ $0.digestTime = value }, NotificationSettingsChange(digestTime: value)) }, displayedComponents: .hourAndMinute)
                        .labelsHidden().notificationTimeStyle()
                }
            }
            Text("Today's plan, what is overdue, pull requests waiting on you and what changed overnight, in the time zone of your planning settings\(settings.timezone.map { " (\($0))" } ?? ""). A morning with nothing in it sends nothing.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            HStack {
                Button("Preview") { Task { await previewDigest() } }
                Button("Send now") { Task { await sendDigest() } }.disabled(settings.channel == "neither")
            }
            if let digest {
                VStack(alignment: .leading, spacing: 4) {
                    Text(digest.title).font(Theme.body.weight(.medium))
                    Text(digest.body).font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    @ViewBuilder private func quietSection(_ settings: NotificationSettings) -> some View {
        SettingsSection("Quiet hours") {
            Toggle("Hold notifications at night", isOn: Binding(get: { settings.quietHours }, set: { on in edit({ $0.quietHours = on }, NotificationSettingsChange(quietHours: on)) }))
            if settings.quietHours {
                LabeledContent("From") {
                    DatePicker("", selection: timeBinding(settings.quietStart) { value in edit({ $0.quietStart = value }, NotificationSettingsChange(quietStart: value)) }, displayedComponents: .hourAndMinute)
                        .labelsHidden().notificationTimeStyle()
                }
                LabeledContent("Until") {
                    DatePicker("", selection: timeBinding(settings.quietEnd) { value in edit({ $0.quietEnd = value }, NotificationSettingsChange(quietEnd: value)) }, displayedComponents: .hourAndMinute)
                        .labelsHidden().notificationTimeStyle()
                }
            }
            Text("\(settings.quietSummary()). What comes in meanwhile is sent when they end (not if it is a day old by then).").font(Theme.small).foregroundStyle(Theme.secondary)
        }
    }

    @ViewBuilder private func trySection(_ settings: NotificationSettings) -> some View {
        SettingsSection("Try it") {
            HStack {
                Button(working ? "Sending…" : "Send a test") { Task { await sendTest() } }.disabled(working || settings.channel == "neither")
                if settings.channel == "neither" { Text("Choose push, email or both first.").font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            if let testResult { Text(testResult).font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true) }
        }
    }

    @ViewBuilder private var recent: some View {
        SettingsSection("Recent") {
            if let inbox, !inbox.notifications.isEmpty {
                ForEach(inbox.notifications.prefix(20)) { item in
                    Button { open(item) } label: {
                        HStack(alignment: .top, spacing: 8) {
                            Circle().fill(fresh.contains(item.id) ? Theme.accent : Color.clear).frame(width: 7, height: 7).padding(.top, 6)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                                if let body = item.body, !body.isEmpty { Text(body).font(Theme.small).foregroundStyle(Theme.secondary).multilineTextAlignment(.leading).lineLimit(3) }
                                Text(Self.ago(item.createdAt)).font(Theme.small).foregroundStyle(Theme.tertiary)
                            }
                            Spacer(minLength: 0)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            } else {
                Text("Nothing yet. Review requests, your pull requests, overdue tasks, agents and failing sources show up here.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
    }

    // MARK: Helpers

    private func note(_ text: String, warn: Bool = false) -> some View {
        Text(text).font(Theme.small).foregroundStyle(warn ? Theme.danger : Theme.secondary).fixedSize(horizontal: false, vertical: true)
    }

    private static func ago(_ moment: String) -> String {
        guard let date = ISO8601DateFormatter.moment(moment) else { return "" }
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .short
        return formatter.localizedString(for: date, relativeTo: .now)
    }

    /// A time of day kept as "HH:MM" on the server, edited as a Date (only its hour and minute count).
    private func timeBinding(_ text: String, set: @escaping (String) -> Void) -> Binding<Date> {
        Binding {
            let minutes = Clock.minutes(text)
            return Calendar.current.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: .now) ?? .now
        } set: { date in
            let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
            set(Clock.text((parts.hour ?? 0) * 60 + (parts.minute ?? 0)))
        }
    }

    // MARK: Talking to the server

    private func load() async {
        do {
            let found: NotificationSettings = try await session.get("/notifications/settings")
            settings = found
            problem = nil
            let list: NotificationInbox = try await session.get("/notifications", query: ["limit": "30"])
            inbox = list
            fresh.formUnion(list.notifications.filter(\.unseen).map(\.id))
            if list.unseen > 0 { let _: APIClient.Empty? = try? await session.client().send("POST", "/notifications/seen") }
        } catch {
            if settings == nil { problem = error.localizedDescription }
        }
    }

    /// Shows the change at once and sends it; the server's answer (or, if it refused, the old choices) replaces it.
    private func edit(_ local: (inout NotificationSettings) -> Void, _ change: NotificationSettingsChange) {
        guard var next = settings else { return }
        let before = next
        local(&next)
        settings = next
        Task {
            do {
                let saved: NotificationSettings = try await session.client().send("PATCH", "/notifications/settings", body: change)
                settings = saved
                await push.refresh(session: session, settings: saved)
            } catch {
                settings = before
                session.show(.failure, error.localizedDescription)
            }
        }
    }

    /// Sets the event types skipped for one project (an empty list takes it off).
    private func editSkips(_ settings: NotificationSettings, _ id: Int, _ skipped: [String]) {
        edit({ $0.projectSkips = ($0.projectSkips ?? [:]).merging([String(id): skipped]) { _, new in new }.filter { !$0.value.isEmpty } },
             NotificationSettingsChange(projectSkips: [String(id): skipped]))
    }

    private func sendTest() async {
        working = true
        defer { working = false }
        do {
            let result: NotificationTestResult = try await session.client().send("POST", "/notifications/test")
            testResult = "Email: \(result.email). Push: \(result.push)."
        } catch {
            testResult = error.localizedDescription
        }
    }

    private func previewDigest() async {
        do { digest = try await session.get("/notifications/digest") } catch { session.show(.failure, error.localizedDescription) }
    }

    private func sendDigest() async {
        do {
            let sent: DigestPreview = try await session.client().send("POST", "/notifications/digest")
            digest = sent
            session.show(.success, sent.empty ? "Nothing to put in a digest today" : "Sent the digest")
            await load()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func open(_ item: NotificationItem) {
        router.showSettings = false
        NotificationOpener.open(item.url)
    }
}

/// Settings → Notifications → App icon: whether Needs Me's count is on pm's icon, and on the Mac whether as a number (SDC-317).
struct BadgeSection: View {
    @Environment(AppSession.self) private var session
    @AppStorage(AppBadge.key) private var badged = true
    @AppStorage(AppBadge.numberKey) private var numbered = true
    private let push = PushRegistration.shared

    var body: some View {
        SettingsSection("App icon") {
            Picker("Needs Me badge", selection: $badged) {
                Text("Off").tag(false)
                Text("Badged").tag(true)
            }
            #if os(macOS)
            if badged { Toggle("Show the number", isOn: $numbered) }
            note("While pm is running, its Dock icon is badged when something is on Needs Me: with how many, or with a dot.")
            #else
            note("pm's icon shows how many things are on Needs Me. iPhone and iPad can only badge with the number.")
            if badged, push.allowed == false {
                note("Notifications are turned off for pm in iOS Settings, so its icon cannot be badged.", warn: true)
                Button("Open Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } }
            }
            #endif
        }
        .onChange(of: badged) {
            AppBadge.apply(count: session.attention.count)
            #if !os(macOS)
            // The server is told whether to keep sending the number.
            Task { await push.refresh(session: session) }
            #endif
        }
        .onChange(of: numbered) { AppBadge.apply(count: session.attention.count) }
    }

    private func note(_ text: String, warn: Bool = false) -> some View {
        Text(text).font(Theme.small).foregroundStyle(warn ? Theme.danger : Theme.secondary).fixedSize(horizontal: false, vertical: true)
    }
}

extension View {
    /// A typed-in time field on the Mac; the compact picker on iPhone and iPad.
    @ViewBuilder func notificationTimeStyle() -> some View {
        #if os(macOS)
        datePickerStyle(.field).frame(width: 100)
        #else
        datePickerStyle(.compact)
        #endif
    }
}
