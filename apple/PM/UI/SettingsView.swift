import SDCUpdate
import AuthenticationServices
import SeferUI
import SeferBrand
import SwiftUI
#if os(macOS)
import AppKit
import ServiceManagement
#endif

struct SettingsView: View {
    var body: some View {
        #if os(macOS)
        MacSettings()
        #else
        PhoneSettings()
        #endif
    }
}

/// The topics of Settings, the same on the Mac (a sidebar beside the topic) and on the iPhone and iPad (a list that opens the topic).
enum SettingsPane: String, CaseIterable, Identifiable {
    case general, account, tasks, planning, agents, notifications, callTranscription, shortcuts, permissions, connection, about
    var id: String { rawValue }
    var title: String {
        switch self {
        case .general: "General"
        case .account: "Account"
        case .tasks: "Tasks"
        case .planning: "Planning"
        case .agents: "Apps and Agents"
        case .notifications: "Notifications"
        case .callTranscription: "Call Transcription"
        case .shortcuts: "Keyboard Shortcuts"
        case .permissions: "Permissions"
        case .connection: "Connection"
        case .about: "About"
        }
    }
    var icon: String {
        switch self {
        case .general: "settings"
        case .account: "user-round"
        case .tasks: "list-todo"
        case .planning: "calendar"
        case .agents: "bot"
        case .notifications: "bell"
        case .callTranscription: "audio-lines"
        case .shortcuts: "keyboard"
        case .permissions: "shield-check"
        case .connection: "link-2"
        case .about: "info"
        }
    }

    /// What is in the topic, by the words on its switches, for search.
    var keywords: String {
        switch self {
        case .general: "appearance theme dark light app icon login menu bar row preview chips ai chats model delete"
        case .account: "sign in out server"
        case .tasks: "open task sidebar page stale"
        case .planning: "calendar calendars google plan ahead lunch working hours work days breaks blocks free time"
        case .agents: "mac helper agent sync terminal editor claude codex t3 research design repository"
        case .notifications: "push email digest quiet hours badge test"
        case .callTranscription: "record meeting microphone transcript speakers"
        case .shortcuts: "hotkey keys"
        case .permissions: "accessibility microphone access"
        case .connection: "api address token"
        case .about: "version update release"
        }
    }

    /// The topics a search is about: by title first, then by what is in them.
    static func matching(_ query: String, in panes: [SettingsPane] = allCases) -> [SettingsPane] {
        let words = query.lowercased().split(separator: " ").map(String.init).filter { $0 != "settings" }
        guard !words.isEmpty else { return panes }
        let titled = panes.filter { pane in words.allSatisfy { pane.title.lowercased().contains($0) } }
        return titled + panes.filter { pane in !titled.contains(pane) && words.allSatisfy { "\(pane.title) \(pane.keywords)".lowercased().contains($0) } }
    }

    /// The topics this device has: the Mac's call transcription and global shortcuts are the Mac's alone, and a task opens in a pane only where there is room.
    @MainActor
    static var available: [SettingsPane] {
        #if os(macOS)
        allCases
        #else
        allCases.filter { ![.callTranscription, .shortcuts].contains($0) && ($0 != .tasks || Platform.hasTaskPane) }
        #endif
    }
}

/// One topic's sections.
private struct SettingsPaneForm: View {
    var pane: SettingsPane

    var body: some View {
        Form {
            switch pane {
            case .general:
                #if os(macOS)
                GeneralSection()
                ChatsSection()
                #endif
                AppearanceSection()
                TaskPreviewSection()
            case .account: AccountSection()
            case .tasks: TaskOpeningSection()
            case .planning:
                PlanAheadSection()
                WorkHoursSection()
                LunchSection()
                BlockSizesSection()
                TodayViewSection()
                CalendarsSection()
            case .agents:
                MacHelperSection()
                AgentAppSection()
            case .notifications: NotificationsSection()
            case .permissions: PermissionsSection()
            case .connection: ConnectionSection()
            case .about: AboutSection()
            #if os(macOS)
            case .callTranscription: CallTranscriptionSettings()
            case .shortcuts: ShortcutsSections()
            #else
            case .callTranscription, .shortcuts: EmptyView()
            #endif
            }
        }
        .pageForm(labelWidth: 180)
        // A topic with one section does not repeat its title above it; the shortcuts', Call Transcription's and Notifications' sections keep theirs.
        .environment(\.showsSectionTitles, [.shortcuts, .callTranscription, .notifications, .planning, .general, .agents].contains(pane))
        .navigationTitle(pane.title)
    }
}

#if !os(macOS)
/// Settings on the iPhone and iPad: a list of topics, each opening its own page (the Mac's sidebar, as a list).
private struct PhoneSettings: View {
    @Environment(AppRouter.self) private var router
    @State private var search = ""
    @State private var opened: SettingsPane?

    var body: some View {
        List(SettingsPane.matching(search, in: SettingsPane.available)) { pane in
            Button { opened = pane } label: {
                HStack { Label(pane.title, icon: pane.icon).foregroundStyle(Theme.primary); Spacer(); Lucide("chevron-right", size: 13).foregroundStyle(Theme.tertiary) }
                    .contentShape(Rectangle())
            }
        }
        .searchable(text: $search)
        .navigationDestination(item: $opened) { SettingsPaneForm(pane: $0) }
        // Opened on a topic (the launcher, a Sign in button).
        .onChange(of: router.settingsPane, initial: true) {
            if let pane = router.settingsPane.flatMap(SettingsPane.init(rawValue:)) { opened = pane }
            router.settingsPane = nil
        }
    }
}
#endif

/// A form section whose title the Mac's Settings leaves out when the topic's own title says the same.
struct SettingsSection<Content: View>: View {
    var title: String
    @ViewBuilder var content: Content
    @Environment(\.showsSectionTitles) private var showsTitle

    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        Section {
            content
        } header: {
            if showsTitle { Text(title) }
        }
    }
}

private struct SectionTitlesKey: EnvironmentKey { static let defaultValue = true }
extension EnvironmentValues {
    var showsSectionTitles: Bool {
        get { self[SectionTitlesKey.self] }
        set { self[SectionTitlesKey.self] = newValue }
    }
}

#if os(macOS)
/// The Mac's Settings window, laid out like System Settings: a sidebar of topics and the chosen topic's options beside it.
private struct MacSettings: View {
    // Opens on the topic you were last on.
    @AppStorage("settings.pane") private var stored = SettingsPane.general.rawValue

    private var current: SettingsPane { SettingsPane(rawValue: stored) ?? .general }
    @State private var search = ""
    private var pane: Binding<SettingsPane?> {
        Binding(get: { current }, set: { if let value = $0 { stored = value.rawValue } })
    }

    var body: some View {
        NavigationSplitView {
            List(SettingsPane.matching(search), selection: pane) { item in
                Label(item.title, icon: item.icon).tag(item)
            }
            .listStyle(.sidebar)
            .searchable(text: $search, placement: .sidebar)
            // The first topic found shows as you type.
            .onChange(of: search) { if !search.isEmpty, let first = SettingsPane.matching(search).first { stored = first.rawValue } }
            .navigationSplitViewColumnWidth(190)
            .toolbar(removing: .sidebarToggle)
        } detail: {
            SettingsPaneForm(pane: current)
        }
        .navigationSplitViewStyle(.balanced)
        .frame(width: 780, height: 540)
    }
}

/// Starting pm at login, and whether it shows in the menu bar.
private struct GeneralSection: View {
    @AppStorage("menuBarIcon") private var menuBarIcon = true
    @State private var launchAtLogin = SMAppService.mainApp.status == .enabled
    @State private var message: String?

    var body: some View {
        SettingsSection("General") {
            Toggle("Open pm when you log in", isOn: Binding(get: { launchAtLogin }, set: { setLaunchAtLogin($0) }))
            Toggle("Show pm in the menu bar", isOn: $menuBarIcon)
                .help("Keeps global shortcuts working when the window is closed")
            if let message { Text(message).font(Theme.small).foregroundStyle(Theme.danger) }
        }
        .onAppear { launchAtLogin = SMAppService.mainApp.status == .enabled }
    }

    private func setLaunchAtLogin(_ on: Bool) {
        message = nil
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            message = error.localizedDescription
        }
        launchAtLogin = SMAppService.mainApp.status == .enabled
        if on, SMAppService.mainApp.status == .requiresApproval {
            message = "Allow pm under System Settings → General → Login Items."
        }
    }
}

/// The model a new chat with AI starts with, and how long chats are kept.
private struct ChatsSection: View {
    @AppStorage(ChatStore.keepDaysKey) private var keepDays = 0

    @AppStorage(ChatModel.defaultKey) private var model = ChatModel.fallback.rawValue

    var body: some View {
        SettingsSection("Chats") {
            LabeledContent("Default model") {
                RichMenuPicker(selection: $model, options: ChatModel.allCases.map { .init($0.rawValue, $0.title, mark: .symbol($0.icon)) })
            }
            LabeledContent("Delete after") {
                Picker("Delete after", selection: $keepDays) {
                    Text("Never").tag(0)
                    Text("30 days").tag(30)
                    Text("1 year").tag(365)
                }
                .labelsHidden().fixedSize()
            }
        }
    }
}

/// The global shortcuts (they work while another app is in front) and the ones that only work while pm is.
private struct ShortcutsSections: View {
    var body: some View {
        SettingsSection("From any app") {
            ForEach(ShortcutAction.allCases.filter(\.isGlobal)) { action in
                LabeledContent(action.title) { ShortcutRecorder(action: action) }
                    .help(action == .newTask ? "Starts with your selected text, which needs Accessibility access" : "Works while pm is running")
            }
        }
        SettingsSection("In pm") {
            ForEach(ShortcutAction.allCases.filter { !$0.isGlobal }) { action in
                LabeledContent(action.title) { ShortcutRecorder(action: action) }
            }
        }
    }
}
#endif

/// The Mac helper (`pm agent`), and when the sources last synced.
private struct MacHelperSection: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @State private var starting = false

    private static let command = "pm agent install"

    var body: some View {
        SettingsSection("Status") {
            if let agent = session.overview?.agent {
                LabeledContent("Mac helper") {
                    HStack(spacing: 8) {
                        StatusText(agent.online ? "Running" : "Offline", icon: agent.online ? "circle-check" : "triangle-alert", color: agent.online ? Theme.success : Theme.inProgress)
                        if !agent.online {
                            #if os(macOS)
                            Button(starting ? "Starting…" : "Start", icon: "play") { Task { await start() } }.disabled(starting).help(Self.command)
                            #endif
                            Button { Pasteboard.copy(Self.command); session.show(.success, "Copied \(Self.command)") } label: { Lucide("clipboard") }
                                .buttonStyle(.quiet).help("Copy \(Self.command)").accessibilityLabel("Copy the command that starts it")
                        }
                    }
                }
                .help("Runs agents, the terminal and the editor on your Mac")
                if let standby = agent.standby { LabeledContent("Standby" + (standby.host.map { " on \($0)" } ?? ""), value: standby.online ? "Ready" : "Offline") }
            }
            LabeledContent("Sync") {
                HStack(spacing: 8) {
                    TimelineView(.everyMinute) { context in Text(SyncStatus.text(session.lastSynced, now: context.date)) }
                    Button(session.isSyncing ? "Syncing…" : "Sync now", icon: "refresh-cw") { Task { await session.sync() } }.disabled(session.isSyncing)
                }
            }
            ForEach((session.overview?.sync ?? []).filter { !$0.ok && $0.finishedAt != nil }, id: \.source) { failed in
                Button {
                    #if !os(macOS)
                    router.showSettings = false
                    #endif
                    router.open(.source(failed.source))
                    MainWindow.show()
                } label: { Label("\(TaskSource.name(failed.source)) sync failed", icon: "triangle-alert").foregroundStyle(Theme.danger) }
                .buttonStyle(.plain)
            }
        }
        .task { if session.overview == nil { await session.loadOverview() } }
    }

    #if os(macOS)
    /// Installs and starts the helper with the `pm` on your PATH.
    private func start() async {
        starting = true
        defer { starting = false }
        let failure = await Task.detached { () -> String? in
            let process = Process()
            process.executableURL = URL(filePath: "/bin/zsh")
            process.arguments = ["-lc", "pm agent install"]
            let output = Pipe()
            process.standardOutput = FileHandle.nullDevice
            process.standardError = output
            do { try process.run() } catch { return error.localizedDescription }
            let said = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            process.waitUntilExit()
            return process.terminationStatus == 0 ? nil : said.isEmpty ? "pm agent install failed" : said
        }.value
        if let failure { session.show(.failure, failure); return }
        // The helper says it is there within a few seconds.
        try? await Task.sleep(for: .seconds(3))
        await session.loadOverview()
    }
    #endif
}

/// Where the app talks to: the API's address and access token.
private struct ConnectionSection: View {
    @Environment(AppSession.self) private var session
    @State private var url = ""
    @State private var token = ""
    @State private var status = ""

    var body: some View {
        SettingsSection("Connection") {
            LabeledContent("API address") {
                TextField("API address", text: $url, prompt: Text(Connection.defaultURL)).labelsHidden()
                    .help("Local: http://127.0.0.1:9101. Remote: the web address plus /api.")
            }
            LabeledContent("Access token") {
                SecureField("Access token", text: $token).labelsHidden().help("API_ACCESS_TOKEN")
            }
            HStack {
                Button("Save") { save() }
                Button("Test") { Task { await test() } }
                Text(status).font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .onAppear {
            url = session.connection.url
            token = session.connection.token
        }
    }

    private func save() {
        session.connection = Connection(url: url.trimmingCharacters(in: .whitespacesAndNewlines), token: token.trimmingCharacters(in: .whitespacesAndNewlines), oauth: session.connection.oauth)
        status = "Saved"
    }

    private func test() async {
        save()
        status = "Testing…"
        do {
            let _: Overview = try await session.get("/overview")
            status = "Connected"
        } catch {
            status = error.localizedDescription
        }
    }
}

/// Light, dark or as the system is (the default); the first of Appearance's options.
struct AppearanceSection: View {
    @AppStorage(AppearanceMode.key) private var raw = AppearanceMode.system.rawValue

    var body: some View {
        SettingsSection("Appearance") {
            LabeledContent("Theme") {
                Picker("Theme", selection: $raw) {
                    ForEach(AppearanceMode.allCases) { Text($0.title).tag($0.rawValue) }
                }
                .pickerStyle(.segmented).labelsHidden().fixedSize()
            }
            HStack(spacing: 12) {
                ForEach([ColorScheme.light, .dark], id: \.self) { scheme in
                    ThemeSample(scheme: scheme, chosen: AppearanceMode.stored(raw).colorScheme.map { $0 == scheme } ?? true)
                }
                Spacer(minLength: 0)
            }
            .accessibilityHidden(true)
            AppIconPicker()
        }
    }
}

/// The app icon: System (light or dark with the device, the default), or Light or Dark always.
private struct AppIconPicker: View {
    @AppStorage(AppIconChoice.key) private var raw = AppIconChoice.system.rawValue

    private var choice: AppIconChoice { AppIconChoice.stored(raw) }

    private static var note: String {
        #if os(macOS)
        "A fixed icon only applies in the Dock while pm is open."
        #else
        "iOS asks you to confirm an icon change."
        #endif
    }

    var body: some View {
        if AppIconChoice.canChange {
            VStack(alignment: .leading, spacing: 10) {
                LabeledContent("App icon") {
                    Picker("App icon", selection: $raw) {
                        ForEach(AppIconChoice.allCases) { Text($0.title).tag($0.rawValue) }
                    }
                    .pickerStyle(.segmented).labelsHidden().fixedSize()
                }
                .help(Self.note)
                HStack(spacing: 12) {
                    ForEach([AppIconChoice.light, .dark]) { option in
                        let chosen = choice == .system || choice == option
                        VStack(spacing: 4) {
                            Image(option.assetName ?? "")
                                .resizable().frame(width: 56, height: 56)
                                .clipShape(RoundedRectangle(cornerRadius: 56 * 0.2237, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 56 * 0.2237, style: .continuous).stroke(chosen ? Theme.accent : Theme.divider, lineWidth: chosen ? 2 : 1))
                            Text(option.title).font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .accessibilityHidden(true)
            }
            .onChange(of: raw, initial: true) {
                #if os(macOS)
                choice.apply()
                #else
                Task { await choice.apply() }
                #endif
            }
        }
    }

}

/// A small made-up window drawn in one theme, whatever the app is in, so the choice can be judged before it is made. The one(s) in use are outlined.
private struct ThemeSample: View {
    var scheme: ColorScheme
    var chosen: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 6) {
                    Capsule().fill(Theme.accent).frame(height: 5)
                    Capsule().fill(Theme.tertiary).frame(height: 5)
                    Capsule().fill(Theme.tertiary).frame(height: 5)
                    Spacer(minLength: 0)
                }
                .padding(8).frame(width: 38).background(Theme.sidebar)
                VStack(alignment: .leading, spacing: 6) {
                    Capsule().fill(Theme.primary).frame(width: 60, height: 7)
                    sampleRow(done: false)
                    sampleRow(done: true)
                    Spacer(minLength: 0)
                }
                .padding(8).frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(width: 160, height: 92)
            .background(Theme.canvas)
            .clipShape(RoundedRectangle(cornerRadius: Theme.radiusMedium))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusMedium).stroke(chosen ? Theme.accent : Theme.divider, lineWidth: chosen ? 2 : 1))
            .environment(\.colorScheme, scheme)
            Text(scheme == .dark ? "Dark" : "Light").font(Theme.small).foregroundStyle(Theme.secondary)
        }
    }

    private func sampleRow(done: Bool) -> some View {
        HStack(spacing: 5) {
            Circle().stroke(done ? Theme.done : Theme.inProgress, lineWidth: 1.5).frame(width: 7, height: 7)
            Capsule().fill(done ? Theme.secondary : Theme.primary).frame(width: done ? 40 : 56, height: 5)
            Spacer(minLength: 0)
            Capsule().fill(Theme.divider).frame(width: 18, height: 7)
        }
    }
}

/// A made-up task drawn by the real task row, so what the switches below choose is seen as it will be in a list. Nothing in it can be pressed.
private struct TaskSample: View {
    private var task: PMTask {
        let today = Day.today()
        return PMTask(id: -1, title: "Update the pricing page", source: "linear", kind: "task", state: "active",
                      dueDate: Day.adding(3, to: today), plannedFor: today, focus: false,
                      clientName: "Example Co", clientColor: "#419f95", projectName: "Website",
                      prStatus: PRStatus(checks: "passing", review: "approved"), prCount: 1, threadStatus: "working",
                      assignedBy: "Dana", assignedAt: ISO8601DateFormatter().string(from: .now))
    }

    var body: some View {
        // The two-line layout, whatever the width: the chips wrap instead of squeezing the title away in a settings pane.
        TaskRow(task: task, showAssigned: true, narrowBelow: .infinity)
            .background(Theme.canvas)
            .clipShape(RoundedRectangle(cornerRadius: Theme.radiusMedium))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusMedium).stroke(Theme.divider))
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// What a task's row shows: an icon for its agent and its pull request, and each chip. Saved with the person at the server, so the web app and every device agree.
struct TaskPreviewSection: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        SettingsSection("Tasks") {
            Text("Preview").font(Theme.heading)
            TaskSample()
            ForEach(TaskPreview.Item.allCases) { item in
                Toggle(isOn: Binding(get: { session.taskPreview.shows(item) }, set: { shown in Task { await choose(item, shown: shown) } })) {
                    Text(item.title)
                }
                .help(item.detail)
            }
        }
    }

    private func choose(_ item: TaskPreview.Item, shown: Bool) async {
        let before = session.taskPreview
        session.taskPreview = before.setting(item, shown: shown)
        do {
            let saved: TaskPreviewPreferences = try await session.client().send("PATCH", "/preferences", body: ["task_preview": [item.key: shown]])
            session.taskPreview = saved.preview
        } catch {
            session.taskPreview = before
            session.show(.failure, error.localizedDescription)
        }
    }
}

private struct AboutSection: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        SettingsSection("About") {
            LabeledContent("Version", value: BuildStatus.running)
            if let branch = BuildStatus.branch { LabeledContent("Branch", value: branch) }
            if !AppEnvironment.isTest {
                Button(session.updater.checking ? "Checking…" : "Check for updates", icon: "refresh-cw") { Task { await session.updater.checkForUpdate() } }.disabled(session.updater.checking)
            }
            if let release = session.updater.status.installable {
                LabeledContent("Latest release") {
                    if let link = release.link { Link(release.version, destination: link) } else { Text(release.version) }
                }
                if session.updater.status.isDevelopment {
                    Label(session.updatesFromRepo ? "This is a development build. Install \(release.version) from your pm repository." : "This is a development build. Install \(release.version) from the release page.", icon: "code-xml").font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    Label(session.updatesFromRepo ? "This build is out of date. Update to \(release.version) from your pm repository." : "This build is out of date. Install \(release.version) from the release page.", icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.inProgress)
                }
                if let step = session.updater.progress {
                    StepProgressBar(step.text, fraction: step.fraction)
                } else if session.updatesFromRepo {
                    Button(session.updater.updating ? "Updating…" : session.updater.status.isDevelopment ? "Install \(release.version)" : "Update now", icon: "download") { Task { await session.updater.installUpdate() } }.disabled(session.updater.updating)
                }
            }
            if let message = session.updateStatus.message {
                Label(message, icon: "triangle-alert").font(Theme.small).foregroundStyle(session.updateStatus == .required ? Theme.danger : Theme.inProgress)
            }
            #if !os(macOS)
            UpdateFromMacRows()
            #endif
        }
    }
}

/// Whether a task opens in a pane beside the list or as a page of its own.
private struct TaskOpeningSection: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    @State private var staleDays = 30
    private static let staleChoices = [7, 14, 30, 60, 90, 180, 365]

    var body: some View {
        @Bindable var router = router
        SettingsSection("Tasks") {
            LabeledContent("Open a task") {
                RichMenuPicker(selection: $router.taskOpening, options: AppRouter.TaskOpening.allCases.map { .init($0, $0.title, mark: .symbol($0.icon)) })
            }
            .help("Sidebar: beside the list. Page: fills the window.")
            LabeledContent("Stale after") {
                RichMenuPicker(selection: Binding(get: { staleDays }, set: { value in Task { await chooseStale(value) } }),
                               options: (Self.staleChoices + (Self.staleChoices.contains(staleDays) ? [] : [staleDays])).sorted().map { .init($0, "\($0) days", mark: .symbol("hourglass")) })
            }
            .help("Open tasks untouched this long are marked stale")
        }
        .task { if let found: StaleSetting = try? await session.get("/settings") { staleDays = found.staleDays } }
    }

    private func chooseStale(_ days: Int) async {
        let before = staleDays
        staleDays = days
        do {
            let saved: StaleSetting = try await session.client().send("PATCH", "/settings", body: StaleSetting(staleDays: days))
            staleDays = saved.staleDays
        } catch {
            staleDays = before
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Which Google calendars planning reads. A calendar set to ignore is never read, so the AI never sees its events either.
private struct CalendarsSection: View {
    @Environment(AppSession.self) private var session
    @State private var calendars: [PlanCalendar] = []
    @State private var target = ""
    @State private var message: String?
    @State private var connecting = false
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession

    var body: some View {
        SettingsSection("Calendars to plan around") {
            if calendars.isEmpty {
                LabeledContent {
                    Button { Task { await connect() } } label: {
                        Label(connecting ? "Connecting…" : "Connect Google", icon: "calendar")
                    }
                    .disabled(connecting)
                } label: {
                    Text(message ?? "No calendars").font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
            ForEach(calendars) { calendar in
                Toggle(isOn: binding(calendar)) {
                    HStack(spacing: 6) {
                        Text(calendar.name)
                        if let login = calendar.accountLogin { Text(login).font(Theme.small).foregroundStyle(Theme.secondary) }
                        if calendar.accountOff == true { Text("Calendars are off for this account").font(Theme.small).foregroundStyle(Theme.secondary) }
                    }
                }
                .disabled(calendar.accountOff == true)
            }
            if !calendars.isEmpty {
                LabeledContent("Add planned events to") {
                    RichMenuPicker(selection: targetBinding, options: [.init("", "Main calendar (automatic)", mark: .symbol("calendar"))]
                        + calendars.filter { ["owner", "writer"].contains($0.accessRole ?? "") && $0.accountOff != true }.map {
                            .init("\($0.accountId):\($0.googleId)", $0.name, detail: $0.accountLogin, mark: .color(Color(hex: $0.color)))
                        })
                }
                .help("Booked plans go on this calendar")
            }
        }
        .task { await load() }
    }

    private func connect() async {
        connecting = true
        defer { connecting = false }
        if await signInToProvider("google", session: session, web: webAuthenticationSession) { await load() }
    }

    private var targetBinding: Binding<String> {
        Binding(get: { target }, set: { value in Task { await chooseTarget(value) } })
    }

    private func chooseTarget(_ value: String) async {
        let before = target
        target = value
        let parts = value.split(separator: ":", maxSplits: 1).map(String.init)
        do {
            let chosen: TargetCalendar? = parts.count == 2 ? TargetCalendar(accountId: Int(parts[0]) ?? 0, calendarId: parts[1]) : nil
            let _: APIClient.Empty = try await session.client().send("PATCH", "/planning/settings", body: TargetBody(targetCalendar: chosen))
        } catch {
            target = before
            session.show(.failure, error.localizedDescription)
        }
    }

    private func binding(_ calendar: PlanCalendar) -> Binding<Bool> {
        Binding(
            get: { calendars.first { $0.id == calendar.id }?.includeBusy ?? calendar.includeBusy },
            set: { use in Task { await set(calendar, use) } }
        )
    }

    private func load() async {
        do {
            let list: CalendarList = try await session.get("/calendars")
            calendars = list.calendars
            if let chosen = list.target { target = "\(chosen.accountId):\(chosen.calendarId)" }
        } catch {
            message = error.localizedDescription
        }
    }

    private func set(_ calendar: PlanCalendar, _ use: Bool) async {
        guard let index = calendars.firstIndex(where: { $0.id == calendar.id }) else { return }
        calendars[index].includeBusy = use
        do {
            let _: PlanCalendar = try await session.client().send("PATCH", "/calendars/\(calendar.id)", body: CalendarUse(includeBusy: use))
        } catch {
            calendars[index].includeBusy = !use
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Who the app is signed in as, and signing in or out. A local stack accepts its development token, so signing in is only
/// needed for a server that asks for it (such as pm.example.com).
private struct AccountSection: View {
    @Environment(AppSession.self) private var session
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var server = ""
    @State private var working = false
    @State private var error: String?

    var body: some View {
        SettingsSection("Account") {
            if session.connection.oauth != nil {
                LabeledContent("Signed in", value: session.email ?? "yes")
                Button("Sign out") { Task { await session.signOut() } }
            } else {
                LabeledContent("Server address") { TextField("Server address", text: $server, prompt: Text(Connection.defaultURL)).labelsHidden()
                }
                HStack {
                    Button(working ? "Signing in…" : "Sign in…") { Task { await signIn() } }.disabled(working)
                        .help("Not needed on a local stack. Disconnect on the web under API keys › Connected apps.")
                    if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger) }
                }
            }
        }
        .onAppear { server = session.connection.url }
    }

    private func signIn() async {
        working = true
        error = nil
        defer { working = false }
        do {
            let web = webAuthenticationSession
            try await session.signIn(server: server.trimmingCharacters(in: .whitespacesAndNewlines)) { url in
                try await web.authenticate(using: url, callback: .customScheme(AppLink.scheme), additionalHeaderFields: [:])
            }
        } catch let failure as ASWebAuthenticationSessionError where failure.code == .canceledLogin {
            // closed the sheet
        } catch {
            self.error = error.localizedDescription
        }
    }
}

