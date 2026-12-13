import AuthenticationServices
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
private enum SettingsPane: String, CaseIterable, Identifiable {
    case general, account, tasks, notes, planning, agents, notifications, callTranscription, shortcuts, permissions, connection, about
    var id: String { rawValue }
    var title: String {
        switch self {
        case .general: "General"
        case .account: "Account"
        case .tasks: "Tasks"
        case .notes: "Notes"
        case .planning: "Planning"
        case .agents: "Agents"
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
        case .notes: "notebook-pen"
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

    /// The topics this device has: the Mac's launch at login, call transcription and global shortcuts are the Mac's alone, and a task opens in a pane only where there is room.
    @MainActor
    static var available: [SettingsPane] {
        #if os(macOS)
        allCases
        #else
        allCases.filter { ![.general, .callTranscription, .shortcuts].contains($0) && ($0 != .tasks || Platform.hasTaskPane) }
        #endif
    }
}

/// One topic's sections.
private struct SettingsPaneForm: View {
    var pane: SettingsPane

    var body: some View {
        Form {
            switch pane {
            case .account: AccountSection()
            case .tasks: TaskOpeningSection()
            case .notes: NotesSettingsSection()
            case .planning: CalendarsSection()
            case .agents: AgentAppSection()
            case .notifications: NotificationsSection()
            case .permissions: PermissionsSection()
            case .connection: ConnectionSection()
            case .about: AboutSection()
            #if os(macOS)
            case .general: GeneralSection()
            case .callTranscription: CallTranscriptionSettings()
            case .shortcuts: ShortcutsSections()
            #else
            case .general, .callTranscription, .shortcuts: EmptyView()
            #endif
            }
        }
        .formStyle(.grouped)
        // A topic with one section does not repeat its title above it; the shortcuts', Call Transcription's and Notifications' sections keep theirs.
        .environment(\.showsSectionTitles, [.shortcuts, .callTranscription, .notifications].contains(pane))
        .navigationTitle(pane.title)
    }
}

#if !os(macOS)
/// Settings on the iPhone and iPad: a list of topics, each opening its own page (the Mac's sidebar, as a list).
private struct PhoneSettings: View {
    var body: some View {
        List(SettingsPane.available) { pane in
            NavigationLink(value: pane) { Label(pane.title, icon: pane.icon) }
        }
        .navigationDestination(for: SettingsPane.self) { SettingsPaneForm(pane: $0) }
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
    private var pane: Binding<SettingsPane?> {
        Binding(get: { current }, set: { if let value = $0 { stored = value.rawValue } })
    }

    var body: some View {
        NavigationSplitView {
            List(SettingsPane.allCases, selection: pane) { item in
                Label(item.title, icon: item.icon).tag(item)
            }
            .listStyle(.sidebar)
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
            if let message { Text(message).font(Theme.small).foregroundStyle(Theme.danger) }
            Text("The menu bar item opens the launcher and New task, and keeps pm's global shortcuts working while its window is closed. pm agent starts at login on its own (pm agent install).")
                .font(Theme.small).foregroundStyle(Theme.secondary)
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

/// The global shortcuts (they work while another app is in front) and the ones that only work while pm is.
private struct ShortcutsSections: View {
    var body: some View {
        SettingsSection("From any app") {
            ForEach(ShortcutAction.allCases.filter(\.isGlobal)) { action in
                LabeledContent(action.title) { ShortcutRecorder(action: action) }
            }
            Text("They work while pm is running; pm lives in the menu bar when its window is closed.").font(Theme.small).foregroundStyle(Theme.secondary)
            Text("With text selected in another app, the New task shortcut starts the description with it. macOS asks once to let pm use Accessibility for that (System Settings → Privacy & Security → Accessibility); without it the form opens empty.").font(Theme.small).foregroundStyle(Theme.secondary)
        }
        SettingsSection("In pm") {
            ForEach(ShortcutAction.allCases.filter { !$0.isGlobal }) { action in
                LabeledContent(action.title) { ShortcutRecorder(action: action) }
            }
            Text("They work while pm is in front, and show beside their items in the File menu.").font(Theme.small).foregroundStyle(Theme.secondary)
        }
        Text("Click a shortcut, then press the keys you want (hold Control, Option or Command). Esc cancels.").font(Theme.small).foregroundStyle(Theme.secondary)
    }
}
#endif

/// Where the app talks to: the API's address and access token.
private struct ConnectionSection: View {
    @Environment(AppSession.self) private var session
    @State private var url = ""
    @State private var token = ""
    @State private var status = ""

    var body: some View {
        SettingsSection("Connection") {
            TextField("API address", text: $url, prompt: Text(Connection.defaultURL))
            SecureField("Access token", text: $token)
            HStack {
                Button("Save") { save() }
                Button("Test") { Task { await test() } }
                Text(status).font(Theme.small).foregroundStyle(Theme.secondary)
            }
            Text("The address of pm's API: http://127.0.0.1:9101 for the local stack, or the web app's address (with /api) from another device. The token is API_ACCESS_TOKEN from .env; the local stack's development token is the default.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .onAppear {
            url = session.connection.url
            token = session.connection.token
        }
    }

    private func save() {
        session.connection = Connection(url: url.trimmingCharacters(in: .whitespacesAndNewlines), token: token.trimmingCharacters(in: .whitespacesAndNewlines))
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

private struct AboutSection: View {
    var body: some View {
        SettingsSection("About") {
            LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "PMVersion") as? String ?? "dev")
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
            Text("In a sidebar: the task opens beside the list, which stays where it is. As a page: it fills the window, with Back (or Esc) to return to the list.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            LabeledContent("Stale after") {
                RichMenuPicker(selection: Binding(get: { staleDays }, set: { value in Task { await chooseStale(value) } }),
                               options: (Self.staleChoices + (Self.staleChoices.contains(staleDays) ? [] : [staleDays])).sorted().map { .init($0, "\($0) days", mark: .symbol("hourglass")) })
            }
            Text("An open task nobody has touched for this long is stale (the Tasks page's hourglass, `pm ls --stale`). One you starred, planned, started or put an agent on lately is not.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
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

    var body: some View {
        SettingsSection("Calendars to plan around") {
            if calendars.isEmpty {
                Text(message ?? "No calendars yet. Connect a Google account on the Accounts page.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            ForEach(calendars) { calendar in
                Toggle(isOn: binding(calendar)) {
                    HStack(spacing: 6) {
                        Text(calendar.name)
                        if let login = calendar.accountLogin { Text(login).font(Theme.small).foregroundStyle(Theme.secondary) }
                    }
                }
            }
            if !calendars.isEmpty {
                Text("On: events on it are kept clear when planning. Off: it is ignored.").font(Theme.small).foregroundStyle(Theme.secondary)
                LabeledContent("Add planned events to") {
                    RichMenuPicker(selection: targetBinding, options: [.init("", "Main calendar (automatic)", mark: .symbol("calendar"))]
                        + calendars.filter { ["owner", "writer"].contains($0.accessRole ?? "") }.map {
                            .init("\($0.accountId):\($0.googleId)", $0.name, detail: $0.accountLogin, mark: .color(Color(hex: $0.color)))
                        })
                }
                Text("Booking a plan puts its events on this existing calendar. pm never creates a calendar of its own.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .task { await load() }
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
                TextField("Server address", text: $server, prompt: Text(Connection.defaultURL))
                HStack {
                    Button(working ? "Signing in…" : "Sign in…") { Task { await signIn() } }.disabled(working)
                    if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger) }
                }
                Text("Opens pm\u{2019}s sign-in page in a secure sheet. This Mac then appears under Account settings › API keys › Connected apps on the web, where you can disconnect it. A local stack needs no sign-in.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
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

/// Where notes are: the folder on this Mac (which `pm agent` reads and sends to a pm that cannot) and the app notes files open in.
private struct NotesSettingsSection: View {
    @Environment(AppSession.self) private var session
    @State private var app = "obsidian"
    @State private var apps = ["obsidian", "zed", "vscode", "cursor"]
    #if os(macOS)
    @State private var folder = Connection.readNotesFolder(home: Connection.homeDirectory) ?? ""
    @State private var message: String?
    #endif

    private static let names = ["obsidian": "Obsidian", "zed": "Zed", "vscode": "VS Code", "cursor": "Cursor"]

    var body: some View {
        SettingsSection("Notes") {
            #if os(macOS)
            LabeledContent("Notes folder on this Mac") {
                HStack(spacing: 8) {
                    Text(folder.isEmpty ? "Not set" : (folder as NSString).abbreviatingWithTildeInPath)
                        .foregroundStyle(folder.isEmpty ? Theme.secondary : Theme.primary).lineLimit(1).truncationMode(.middle)
                    Button("Choose…") { choose() }.buttonStyle(.quiet)
                    if !folder.isEmpty { Button("Clear") { save(nil) }.buttonStyle(.quiet) }
                }
            }
            if let message { Text(message).font(Theme.small).foregroundStyle(Theme.danger) }
            Text("pm agent reads this folder and sends it to pm (within a minute of a change), and keeps pm's own notes in ~/.pm/notes. The same setting as pm config --notes.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            #endif
            LabeledContent("Open notes files in") {
                RichMenuPicker(selection: Binding(get: { app }, set: { value in Task { await choose(app: value) } }),
                               options: apps.map { .init($0, Self.names[$0] ?? $0, mark: .symbol("file-text")) })
            }
            Text("The app that notes links open. For Obsidian the notes folder has to be inside a vault.").font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .task { await load() }
    }

    private func load() async {
        if let choices: NotesAppChoices = try? await session.get("/settings") {
            app = choices.notesApp
            apps = choices.notesApps
        }
    }

    private func choose(app value: String) async {
        let before = app
        app = value
        do {
            let saved: NotesAppSetting = try await session.client().send("PATCH", "/settings", body: NotesAppSetting(notesApp: value))
            app = saved.notesApp
        } catch {
            app = before
            session.show(.failure, error.localizedDescription)
        }
    }

    #if os(macOS)
    private func choose() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        panel.message = "Choose your notes folder"
        if !folder.isEmpty { panel.directoryURL = URL(fileURLWithPath: folder) }
        if panel.runModal() == .OK, let url = panel.url { save(url.path) }
    }

    private func save(_ path: String?) {
        if Connection.writeNotesFolder(path, home: Connection.homeDirectory) {
            folder = path ?? ""
            message = nil
        } else {
            message = "Could not save to ~/.pm/config.json."
        }
    }
    #endif
}
