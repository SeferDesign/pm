import AuthenticationServices
import SwiftUI
import SeferUI
import SeferBrand

// The web app's Accounts pages: a list of connected accounts, each opening a page of its own, and a form to connect one.

struct AccountStateChip: View {
    var account: Account

    var body: some View {
        switch account.state {
        case .connected: Chip("Connected", icon: "circle-check", tint: Theme.success)
        case .needsReconnect: Chip("Needs reconnecting", icon: "triangle-alert", tint: Theme.danger)
        case .disabled: Chip("Disabled", icon: "ban")
        case .notChecked: Chip("Not checked yet", icon: "circle-dashed")
        }
    }
}

struct AccountsScreen: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Accounts") {
                Menu {
                    ForEach(Provider.all) { provider in
                        Button { router.path.append(.addAccount(provider.id)) } label: { Label(provider.name, source: provider.id) }
                    }
                    .menuIcons()
                } label: {
                    Label("Add account", icon: "plus")
                }
                .menuStyle(.button).buttonStyle(.quiet).fixedSize()
            }
            Hairline()
            Loaded(load: { session in (try await session.get("/accounts") as Accounts).accounts }) { accounts, _ in
                ScrollView {
                    if accounts.isEmpty { EmptyNote(text: "No accounts connected.") }
                    LazyVStack(spacing: 0) {
                        ForEach(sorted(accounts)) { account in
                            ConnectionRow(destination: .account(account.id), title: account.login, detail: detail(account)) {
                                SourceLogo(source: account.provider, size: 20)
                            } status: {
                                AccountStateChip(account: account)
                            }
                        }
                    }
                }
            }
        }
    }

    private func sorted(_ accounts: [Account]) -> [Account] {
        func order(_ account: Account) -> Int { Provider.all.firstIndex { $0.id == account.provider } ?? Provider.all.count }
        return accounts.sorted { (order($0), $0.id) < (order($1), $1.id) }
    }

    private func detail(_ account: Account) -> String {
        [Provider.named(account.provider).name, account.name == account.login ? nil : account.name].compactMap(\.self).joined(separator: " · ")
    }
}

/// Signing in at a provider, in a sheet that comes back to the app; true when an account was connected.
@MainActor
private func signIn(_ provider: String, session: AppSession, web: WebAuthenticationSession) async -> Bool {
    do {
        guard let address = await session.webURL() else {
            session.show(.failure, "pm does not know the web app's address. Set PUBLIC_APP_URL on the server")
            return false
        }
        let start: SignInStart = try await session.client().send("POST", "/accounts/\(provider)/authorize", body: SignInReturn(returnTo: ProviderSignIn.returnPath, origin: address))
        guard let url = URL(string: start.url) else { return false }
        let callback = try await web.authenticate(using: url, callback: .customScheme(AppLink.scheme), additionalHeaderFields: [:])
        switch ProviderSignIn.answer(from: callback, started: url) {
        case .refused(let problem):
            session.show(.failure, problem)
            return false
        case .code(let code, let state):
            let saved: SavedAccount = try await session.client().send("POST", "/accounts/\(provider)/callback", body: SignInCode(code: code, state: state))
            session.show(.success, "Connected \(Provider.named(provider).name) \(saved.account.login)")
            session.didChangeData()
            await session.loadOverview()
            return true
        }
    } catch let failure as ASWebAuthenticationSessionError where failure.code == .canceledLogin {
        return false
    } catch {
        session.show(.failure, error.localizedDescription)
        return false
    }
}

struct AccountScreen: View {
    var id: Int
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var busy = false
    @State private var deleting = false
    @State private var newToken = false

    var body: some View {
        Loaded(load: { session in try await session.get("/accounts") as Accounts }) { accounts, reload in
            if let account = accounts.accounts.first(where: { $0.id == id }) {
                page(account, status: accounts.providers?[account.provider], reload: reload)
            } else {
                EmptyNote(text: "This account is not connected any more.").frame(maxHeight: .infinity, alignment: .top)
            }
        }
    }

    private func page(_ account: Account, status: ProviderStatus?, reload: @escaping () async -> Void) -> some View {
        let provider = Provider.named(account.provider)
        return VStack(spacing: 0) {
            PageTitle(account.login, subtitle: provider.reads)
            Hairline()
            Form {
                connectionSection(account, provider: provider, reload: reload)
                if account.provider == "google", account.state != .disabled, let use = session.googleAccounts.first(where: { $0.accountId == account.id }) {
                    googleSection(use)
                }
                if account.provider == "biz", let status { BizEnvironmentSection(status: status, connected: true, changed: reload) }
                Section {
                    Button(role: .destructive) { deleting = true } label: { Label("Delete account", icon: "trash-2") }.foregroundStyle(Theme.danger)
                } footer: {
                    Text("Projects pinned to it use any account. Access isn’t revoked at \(provider.name).")
                }
            }
            .pageForm()
            .disabled(busy)
        }
        .confirmationDialog("Delete \(account.login)?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Delete account", role: .destructive) { Task { await remove(account) } }
        }
        .sheet(isPresented: $newToken) {
            NavigationStack {
                Form { TokenSection(provider: account.provider, account: account, title: "Reconnect") { newToken = false; await reload() } }
                    .formStyle(.grouped)
                    .navigationTitle("Reconnect \(account.login)")
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { newToken = false } } }
            }
            .frame(minWidth: 320, idealWidth: 480, minHeight: 320)
        }
    }

    private func connectionSection(_ account: Account, provider: Provider, reload: @escaping () async -> Void) -> some View {
        Section("Connection") {
            HStack(spacing: 8) {
                SourceLogo(source: account.provider, size: 20)
                Text(provider.name + (account.token == true && account.provider == "github" ? " (personal access token)" : ""))
                Spacer()
                AccountStateChip(account: account)
            }
            if account.state == .needsReconnect, let message = account.statusMessage {
                Text(message).font(Theme.small).foregroundStyle(Theme.danger)
            } else if account.state == .disabled {
                Text("Disabled. pm does not use it until you enable it.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            if let name = account.name, name != account.login { LabeledContent("Name", value: name) }
            if let connected = account.createdAt.flatMap(ISO8601DateFormatter.moment) { LabeledContent("Connected", value: connected.formatted(.relative(presentation: .named))) }
            if let checked = account.checkedAt.flatMap(ISO8601DateFormatter.moment) { LabeledContent("Checked", value: checked.formatted(.relative(presentation: .named))) }
            // Wraps on a phone.
            FlowLayout(spacing: 8) {
                Button { Task { await check(account, reload: reload) } } label: { Label("Check", icon: "shield-check") }
                Button { Task { await reconnect(account, reload: reload) } } label: { Label("Reconnect", icon: "refresh-cw") }
                Button { Task { await toggle(account, reload: reload) } } label: { Label(account.disabled == true ? "Enable" : "Disable", icon: account.disabled == true ? "power" : "power-off") }
            }
            .buttonStyle(.quiet).labelStyle(.titleAndIcon)
        }
    }

    /// What you use this Google account for: yours alone, so two accounts can serve email while one serves calendars.
    private func googleSection(_ use: GoogleAccountUse) -> some View {
        Section {
            Toggle("Calendar", isOn: Binding(get: { use.calendar }, set: { on in Task { await session.setGoogleUse(use, calendar: on) } }))
            Toggle("Email", isOn: Binding(get: { use.email }, set: { on in Task { await session.setGoogleUse(use, email: on) } }))
            if use.email {
                LabeledContent("Open email in") {
                    RichMenuPicker(selection: Binding(get: { use.emailClient ?? "web" }, set: { client in Task { await session.setGoogleUse(use, emailClient: client) } }),
                                   label: "Open email in", options: GoogleAccountUse.emailClients.map { .init($0.value, $0.title, mark: .app($0.icon)) })
                }
            }
        } header: {
            Text("Use for you")
        } footer: {
            Text("Pick planning calendars in Settings → Planning.")
        }
    }

    private func check(_ account: Account, reload: () async -> Void) async {
        busy = true
        defer { busy = false }
        do {
            let result: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/check")
            switch result.status {
            case "ok": session.show(.success, "\(account.login) works")
            case "needs_reconnect": session.show(.failure, result.message ?? "\(account.login) needs connecting again")
            default: session.show(.failure, result.message ?? "Could not check \(account.login)")
            }
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    /// Off keeps the account but stops pm using it. On tests it first; one that no longer works stays off, and reconnecting turns it on.
    private func toggle(_ account: Account, reload: @escaping () async -> Void) async {
        busy = true
        defer { busy = false }
        do {
            if account.disabled != true {
                let _: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/disable")
                session.show(.success, "Disabled \(account.login)")
            } else {
                let result: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/enable")
                if result.working == true {
                    session.show(.success, "Enabled \(account.login)")
                } else {
                    session.show(.failure, "\(account.login) no longer works")
                    await reload()
                    await reconnect(account, reload: reload)
                    return
                }
            }
            session.didChangeData()
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func reconnect(_ account: Account, reload: () async -> Void) async {
        if account.token == true {
            newToken = true
        } else if await signIn(account.provider, session: session, web: webAuthenticationSession) {
            await reload()
        }
    }

    private func remove(_ account: Account) async {
        do {
            let _: APIClient.Empty = try await session.client().send("DELETE", "/accounts/\(account.id)")
            session.show(.success, "Deleted \(account.login)")
            router.path.removeAll { $0 == .account(account.id) }
            session.didChangeData()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Connecting an account to one service: its sign-in, a token, or what the server still needs.
struct AddAccountScreen: View {
    var provider: String
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var busy = false

    var body: some View {
        let info = Provider.named(provider)
        VStack(spacing: 0) {
            PageTitle("Connect \(info.name)", subtitle: info.reads)
            Hairline()
            Loaded(load: { session in try await session.get("/accounts") as Accounts }) { accounts, reload in
                let status = accounts.providers?[provider]
                Form {
                    if provider == "biz", let status { BizEnvironmentSection(status: status, connected: accounts.accounts.contains { $0.provider == provider }, changed: reload) }
                    if status?.tokenConnect == true {
                        TokenSection(provider: provider, title: "API token") { done() }
                    } else if status?.oauth == true {
                        Section("Sign in") {
                            Button { Task { await connect() } } label: {
                                HStack(spacing: 6) { SourceLogo(source: provider, size: 14); Text(busy ? "Opening…" : "Connect \(info.name) account") }
                            }
                            .buttonStyle(.prominent).disabled(busy)
                        }
                    } else {
                        Section("Set up sign-in") {
                            Text("Register an OAuth app at \(info.name) with this callback URL, set its client id and secret on the server, and restart. See docs/accounts.md.").font(Theme.small)
                            if let uri = status?.redirectUri { Text(uri).font(Theme.mono).textSelection(.enabled) }
                        }
                    }
                    if status?.tokenOption == true { TokenSection(provider: provider, title: "Or use a personal access token") { done() } }
                    if status?.environmentToken == true {
                        Section { Text("A token set on the server is tried after connected accounts.").font(Theme.small).foregroundStyle(Theme.secondary) }
                    }
                }
                .pageForm()
            }
        }
    }

    private func connect() async {
        busy = true
        defer { busy = false }
        if await signIn(provider, session: session, web: webAuthenticationSession) { done() }
    }

    private func done() {
        router.path.removeAll { $0 == .addAccount(provider) }
    }
}

/// The fields a pasted token is connected with: Jira's site, email and token; Bitbucket's email and token; GitHub's token, with a
/// name for it. With an `account` it gives that one a new token.
struct TokenSection: View {
    var provider: String
    var account: Account?
    var title: String
    var done: () async -> Void
    @Environment(AppSession.self) private var session
    @State private var site = ""
    @State private var email = ""
    @State private var name = ""
    @State private var token = ""
    @State private var busy = false

    var body: some View {
        Section {
            if account == nil, provider == "github" { field("Name (optional)", text: $name, prompt: "Such as the organisation") }
            if account == nil, provider == "jira" { field("Site", text: $site, prompt: "acme.atlassian.net") }
            if account == nil, provider != "github" { field("Email", text: $email, prompt: "Your Atlassian email") }
            SecureField(account == nil ? "Token" : "New token", text: $token)
            Button { Task { await submit() } } label: {
                HStack(spacing: 6) { SourceLogo(source: provider, size: 14); Text(busy ? "Checking…" : account == nil ? "Connect with token" : "Reconnect") }
            }
            .buttonStyle(.prominent).disabled(busy || !ready)
        } header: {
            Text(title)
        } footer: {
            Text(Provider.named(provider).tokenHelp)
        }
    }

    private var ready: Bool {
        !token.isEmpty && (account != nil || ((provider != "jira" || !site.isEmpty) && (provider == "github" || !email.isEmpty)))
    }

    private func field(_ label: String, text: Binding<String>, prompt: String) -> some View {
        LabeledContent(label) {
            TextField(label, text: text, prompt: Text(verbatim: prompt)).labelsHidden().autocorrectionDisabled().textInputAutocapitalizationNever().multilineTextAlignment(.trailing)
        }
    }

    private func submit() async {
        busy = true
        defer { busy = false }
        let body = TokenBody(token: token.trimmingCharacters(in: .whitespacesAndNewlines),
                             name: provider == "github" ? name : nil,
                             email: provider == "github" ? nil : account?.login ?? email,
                             site: provider == "jira" ? account?.name ?? site : nil,
                             account: provider == "github" ? account?.id : nil)
        do {
            let saved: SavedAccount = try await session.client().send("POST", "/accounts/\(provider)/token", body: body)
            session.show(.success, "\(account == nil ? "Connected" : "Reconnected") \(Provider.named(provider).name) \(saved.account.login)")
            token = ""
            session.didChangeData()
            await done()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Which Biz to connect to. Switching drops the Biz account and the ties to its clients, so it asks first.
private struct BizEnvironmentSection: View {
    var status: ProviderStatus
    var connected: Bool
    var changed: () async -> Void
    @Environment(AppSession.self) private var session
    @State private var confirm: (environment: String, message: String)?

    private func label(_ name: String) -> String { ["live": "Live", "local": "Local", "custom": "Custom (set on the server)"][name] ?? name }

    var body: some View {
        Section("Which Biz") {
            LabeledContent("Connect to") {
                RichMenuPicker(selection: Binding(get: { status.environment ?? "" }, set: { value in Task { await choose(value, force: false) } }),
                               options: (status.environments ?? []).map { .init($0, label($0), mark: .source("biz")) })
                    .disabled((status.environments?.count ?? 0) < 2)
            }
            if let url = status.webUrl { Text(url).font(Theme.small).foregroundStyle(Theme.secondary) }
        }
        .confirmationDialog(confirm?.message ?? "", isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), titleVisibility: .visible) {
            Button("Switch", role: .destructive) { if let environment = confirm?.environment { Task { await choose(environment, force: true) } } }
        }
    }

    private func choose(_ environment: String, force: Bool) async {
        guard environment != status.environment else { return }
        do {
            let _: APIClient.Empty = try await session.client().send("PATCH", "/settings", body: BizEnvironmentBody(bizEnvironment: environment, force: force))
            session.didChangeData()
            await changed()
        } catch {
            let message = error.localizedDescription
            if !force, message.contains("Confirm to go ahead") {
                confirm = (environment, message.replacingOccurrences(of: ". Confirm to go ahead", with: "."))
            } else {
                session.show(.failure, message)
            }
        }
    }
}
