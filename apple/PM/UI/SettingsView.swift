import AuthenticationServices
import SwiftUI

struct SettingsView: View {
    var body: some View {
        #if os(macOS)
        MacSettings()
        #else
        // The phone and the iPad: one page of sections.
        Form {
            AccountSection()
            ConnectionSection()
            AgentAppSection()
            CalendarsSection()
            if Platform.hasTaskPane { TaskOpeningSection() }
            AboutSection()
        }
        .formStyle(.grouped)
        #endif
    }
}

#if os(macOS)
/// The Mac's Settings window, laid out like System Settings: a sidebar of topics and the chosen topic's options beside it.
private struct MacSettings: View {
    enum Pane: String, CaseIterable, Identifiable {
        case account, tasks, planning, agents, shortcuts, about
        var id: String { rawValue }
        var title: String {
            switch self {
            case .account: "Account"
            case .tasks: "Tasks"
            case .planning: "Planning"
            case .agents: "Agents"
            case .shortcuts: "Keyboard shortcuts"
            case .about: "About"
            }
        }
        var icon: String {
            switch self {
            case .account: "user-round"
            case .tasks: "list-todo"
            case .planning: "calendar"
            case .agents: "bot"
            case .shortcuts: "keyboard"
            case .about: "info"
            }
        }
    }

    // Opens on the topic you were last on.
    @AppStorage("settings.pane") private var stored = Pane.account.rawValue

    private var pane: Binding<Pane?> {
        Binding(get: { Pane(rawValue: stored) ?? .account }, set: { if let value = $0 { stored = value.rawValue } })
    }

    var body: some View {
        NavigationSplitView {
            List(Pane.allCases, selection: pane) { item in
                Label(item.title, icon: item.icon).tag(item)
            }
            .listStyle(.sidebar)
            .navigationSplitViewColumnWidth(190)
            .toolbar(removing: .sidebarToggle)
        } detail: {
            let current = Pane(rawValue: stored) ?? .account
            Form {
                switch current {
                case .account:
                    AccountSection()
                    ConnectionSection()
                case .tasks: TaskOpeningSection()
                case .planning: CalendarsSection()
                case .agents: AgentAppSection()
                case .shortcuts: ShortcutsSections()
                case .about: AboutSection()
                }
            }
            .formStyle(.grouped)
            .navigationTitle(current.title)
        }
        .navigationSplitViewStyle(.balanced)
        .frame(width: 780, height: 540)
    }
}

/// The global shortcuts (they work while another app is in front) and the ones that only work while pm is.
private struct ShortcutsSections: View {
    var body: some View {
        Section("From any app") {
            ForEach(ShortcutAction.allCases.filter(\.isGlobal)) { action in
                LabeledContent(action.title) { ShortcutRecorder(action: action) }
            }
            Text("They work while pm is running; pm lives in the menu bar when its window is closed.").font(Theme.small).foregroundStyle(Theme.secondary)
            Text("With text selected in another app, the New task shortcut starts the description with it. macOS asks once to let pm use Accessibility for that (System Settings → Privacy & Security → Accessibility); without it the form opens empty.").font(Theme.small).foregroundStyle(Theme.secondary)
        }
        Section("In pm") {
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
        Section("Connection") {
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
        Section("About") {
            LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "PMVersion") as? String ?? "dev")
        }
    }
}

/// Whether a task opens in a pane beside the list or as a page of its own.
private struct TaskOpeningSection: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        @Bindable var router = router
        Section("Tasks") {
            LabeledContent("Open a task") {
                RichMenuPicker(selection: $router.taskOpening, options: AppRouter.TaskOpening.allCases.map { .init($0, $0.title, mark: .symbol($0.icon)) })
            }
            Text("In a sidebar: the task opens beside the list, which stays where it is. As a page: it fills the window, with Back (or Esc) to return to the list.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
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
        Section("Calendars to plan around") {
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
        Section("Account") {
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
