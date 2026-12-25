import SwiftUI
import SeferUI
import SeferBrand

// The web app's Sources page: the sources tasks come from and the accounts connected for them, each opening a page of its own.

/// A row that opens a page of its own: a mark, a name with a quieter line under it, what state it is in, and a chevron.
struct ConnectionRow<Mark: View, Status: View>: View {
    var destination: AppRouter.Destination
    var title: String
    var detail: String?
    @ViewBuilder var mark: Mark
    @ViewBuilder var status: Status

    var body: some View {
        VStack(spacing: 0) {
            NavigationLink(value: destination) {
                HStack(spacing: 12) {
                    mark.frame(width: 24)
                    // The state goes under the name where there is no room beside it (a phone), so nothing is cut off.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) {
                            names.fixedSize()
                            Spacer(minLength: 8)
                            status.fixedSize()
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            names
                            status.fixedSize()
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    Lucide("chevron-right", size: 12).foregroundStyle(Theme.tertiary)
                }
                .padding(.horizontal, 24).padding(.vertical, 10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Hairline()
        }
    }

    private var names: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(Theme.body.weight(.medium)).foregroundStyle(Theme.primary)
            if let detail { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary) }
        }
    }
}

/// Only a problem is worth a badge.
private struct SourceStateChip: View {
    var run: SyncRun?

    var body: some View {
        if run?.ok == false { Chip("Problem", icon: "triangle-alert", tint: Theme.danger) }
    }
}

private nonisolated struct SourcesData: Sendable {
    var session: SourceSession
    var runs: [SyncRun]
    var accounts: [Account]

    static func read(_ session: AppSession) async throws -> SourcesData {
        async let flags: SourceSession = session.get("/session")
        async let runs: [SyncRun] = session.get("/sync")
        async let accounts: Accounts = session.get("/accounts")
        return try await SourcesData(session: flags, runs: runs, accounts: accounts.accounts)
    }
}

/// "Synced 5 minutes ago, 12 tasks", or for a source that failed why, and when it last worked.
private func synced(_ run: SyncRun?) -> String? {
    guard let run else { return nil }
    if !run.ok, run.finishedAt != nil {
        let worked = run.lastOkAt.flatMap(ISO8601DateFormatter.moment).map { "Last worked \($0.formatted(.relative(presentation: .named)))" }
        return [run.message ?? "Sync failed", worked].compactMap(\.self).joined(separator: ". ")
    }
    let count = run.itemCount ?? 0
    let tasks = "\(count) \(count == 1 ? "task" : "tasks")"
    guard let moment = run.finishedAt.flatMap(ISO8601DateFormatter.moment) else { return tasks }
    return "Synced \(moment.formatted(.relative(presentation: .named))), \(tasks)"
}

struct SourcesScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Sources") {
                HStack(spacing: 8) {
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
            }
            .syncToolbar()
            Hairline()
            Loaded(load: SourcesData.read) { data, _ in
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(TaskSource.all, id: \.self) { source in
                            if data.session.sources[source] ?? false {
                                let run = data.runs.first { $0.source == source }
                                ConnectionRow(destination: .source(source), title: TaskSource.name(source), detail: synced(run)) {
                                    SourceLogo(source: source, size: 20)
                                } status: {
                                    SourceStateChip(run: run)
                                }
                                .contextMenu { sourceMenu(source, accounts: data.accounts) }
                            } else {
                                unconnected(source)
                            }
                        }
                        if !data.accounts.isEmpty {
                            Text("Accounts").font(Theme.heading).foregroundStyle(Theme.primary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 24).padding(.top, 20).padding(.bottom, 6)
                                .accessibilityAddTraits(.isHeader)
                            Hairline()
                            ForEach(sorted(data.accounts)) { account in
                                ConnectionRow(destination: .account(account.id), title: account.login, detail: detail(account)) {
                                    SourceLogo(source: account.provider, size: 20)
                                } status: {
                                    if account.state == .needsReconnect {
                                        HStack(spacing: 8) {
                                            AccountStateChip(account: account)
                                            Button("Reconnect") { router.reconnect(account: account.id) }.buttonStyle(.quiet)
                                        }
                                    } else if account.state != .connected {
                                        AccountStateChip(account: account)
                                    }
                                }
                                .contextMenu { accountMenu(account) }
                            }
                        }
                    }
                }
            }
        }
    }

    private func sourceMenu(_ source: String, accounts: [Account]) -> some View {
        Group {
            Section {
                Button("Sync", icon: "refresh-cw") { Task { await session.sync() } }
                ForEach(accounts.filter { $0.provider == source && $0.state == .needsReconnect }) { account in
                    Button("Reconnect \(account.login)", icon: "plug") { router.reconnect(account: account.id) }
                }
            }
            Section { Button("Add account", icon: "plus") { router.path.append(.addAccount(source)) } }
        }
        .menuIcons()
    }

    private func accountMenu(_ account: Account) -> some View {
        Group {
            Section {
                Button("Sync", icon: "refresh-cw") { Task { await session.sync() } }
                Button("Reconnect", icon: "plug") { router.reconnect(account: account.id) }
                Button(account.disabled == true ? "Enable" : "Disable", icon: account.disabled == true ? "power" : "power-off") { Task { await toggle(account) } }
            }
            Section { Button("Add account", icon: "plus") { router.path.append(.addAccount(account.provider)) } }
        }
        .menuIcons()
    }

    /// Enabling tests the account; one that no longer works is reconnected.
    private func toggle(_ account: Account) async {
        do {
            let result: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/\(account.disabled == true ? "enable" : "disable")")
            if account.disabled == true, result.working != true { router.reconnect(account: account.id) }
            session.didChangeData()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func unconnected(_ source: String) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                SourceLogo(source: source, size: 20).frame(width: 24)
                Text(TaskSource.name(source)).font(Theme.body.weight(.medium)).foregroundStyle(Theme.primary)
                Spacer(minLength: 8)
                Button("Connect") { router.path.append(.addAccount(source)) }
                    .buttonStyle(.quiet).accessibilityLabel("Connect \(TaskSource.name(source))")
            }
            .padding(.horizontal, 24).padding(.vertical, 8)
            Hairline()
        }
    }

    private func sorted(_ accounts: [Account]) -> [Account] {
        func order(_ account: Account) -> Int { Provider.all.firstIndex { $0.id == account.provider } ?? Provider.all.count }
        return accounts.sorted { (order($0), $0.id) < (order($1), $1.id) }
    }

    private func detail(_ account: Account) -> String {
        [Provider.named(account.provider).name, account.name == account.login ? nil : account.name].compactMap(\.self).joined(separator: ", ")
    }
}

/// One source's page. An old link to pm agent's lands on the list; its status and settings are in Settings.
struct SourceScreen: View {
    var source: String

    var body: some View {
        if source == "agent" { SourcesScreen() } else { SourcePage(source: source) }
    }
}

private nonisolated struct SourcePageData: Sendable {
    var all: SourcesData
    var accounts: [Account]
    var webhooks: WebhookList?
}

private struct SourcePage: View {
    var source: String
    @Environment(AppSession.self) private var session
    @State private var syncing = false
    /// The secret or webhooks just made, shown once.
    @State private var made: WebhookMade?
    @State private var pasted = ""
    @State private var busy = false

    private var name: String { TaskSource.name(source) }

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: name) {
                Button { Task { await sync() } } label: { Label(syncing ? "Syncing…" : "Sync", icon: "refresh-cw") }.buttonStyle(.quiet).disabled(syncing)
                    .help("Sync now")
            }
            Hairline()
            Loaded(load: { [source] session in
                SourcePageData(all: try await SourcesData.read(session),
                               accounts: (try await session.get("/accounts") as Accounts).accounts.filter { $0.provider == source },
                               webhooks: try? await session.get("/webhooks") as WebhookList)
            }) { data, reload in
                let run = data.all.runs.first { $0.source == source }
                Form {
                    syncSection(run, configured: data.all.session.sources[source] ?? false)
                    accountsSection(data.accounts)
                    if let links = data.all.session.links(source) { linksSection(links, reload: reload) }
                    if let hook = data.webhooks?.webhooks.first(where: { $0.source == source }), let help = WebhookHelp.of(source) {
                        liveSection(hook, help: help, list: data.webhooks, reload: reload)
                    }
                }
                .pageForm()
            }
        }
    }

    private func syncSection(_ run: SyncRun?, configured: Bool) -> some View {
        Section("Sync") {
            HStack(spacing: 8) {
                SourceLogo(source: source, size: 20)
                Text(configured ? synced(run) ?? name : name).font(Theme.body)
                Spacer()
                SourceStateChip(run: run)
            }
            if let run, !run.ok, let worked = run.lastOkAt.flatMap(ISO8601DateFormatter.moment) {
                LabeledContent("Last worked", value: worked.formatted(.relative(presentation: .named)))
            }
            if let problems = run?.problems, !problems.isEmpty {
                ForEach(problems, id: \.scope) { problem in
                    Text("\(problem.name ?? problem.scope): \(problem.message ?? "failed")").font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled)
                }
            } else if let message = run?.message, !message.isEmpty {
                Text(message).font(Theme.small).foregroundStyle(run?.ok == true ? Theme.secondary : Theme.danger).textSelection(.enabled)
            }
            if let allowance = run?.allowanceText { LabeledContent("API allowance", value: allowance) }
        }
    }

    private func accountsSection(_ accounts: [Account]) -> some View {
        Section("Accounts") {
            ForEach(accounts) { account in
                NavigationLink(value: AppRouter.Destination.account(account.id)) {
                    HStack { Text(account.login); Spacer(); AccountStateChip(account: account) }
                }
            }
            NavigationLink(value: AppRouter.Destination.addAccount(source)) { Label("Add account", icon: "plus") }
        }
    }

    private func linksSection(_ chosen: String, reload: @escaping () async -> Void) -> some View {
        Section("Links") {
            LabeledContent("Open \(name) links in") {
                RichMenuPicker(selection: Binding(get: { chosen }, set: { value in Task { await chooseLinks(value, reload: reload) } }),
                               options: [.init("app", "\(name) app", mark: .source(source)), .init("web", "Browser", mark: .symbol("app-window"))])
            }
                .help("In the web app")
        }
    }

    private func liveSection(_ hook: Webhook, help: WebhookHelp, list: WebhookList?, reload: @escaping () async -> Void) -> some View {
        Section("Live updates") {
            HStack {
                Text(hook.live ? "Changes show in seconds. The backup sync runs every \(list?.fallbackMinutes ?? 60) minutes."
                     : "Optional. Without a webhook, \(name) is read every \(list?.intervalMinutes ?? 10) minutes.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
                Spacer()
                if hook.live { Chip("Live", icon: "circle-check", tint: Theme.success) }
                else if hook.secretSet { Chip("Waiting", icon: "hourglass", tint: Theme.inProgress) }
                else { Chip("Not set up", icon: "circle-dashed") }
            }
            if let url = hook.url {
                if isLocalAddress(url) { Text("\(name) can’t reach this address. Set up webhooks on the cloud pm.").font(Theme.small).foregroundStyle(Theme.inProgress) }
                copyRow("Webhook URL", url)
            }
            if source == "clickup" || source == "linear" {
                Button("Create in \(name)", icon: "plus") { Task { await create(reload: reload) } }.disabled(busy)
            } else {
                Button(hook.secretSet ? "New secret" : "Set up live updates", icon: "key-round") { Task { await secret(nil, reload: reload) } }.disabled(busy)
            }
            if let made {
                if let list = made.made {
                    Text((list.isEmpty ? "Nothing was created." : "Created for: \(list.joined(separator: ", ")).") + ((made.problems?.isEmpty == false) ? " Could not: \(made.problems!.joined(separator: "; "))." : "")).font(Theme.small)
                }
                if let secret = made.secret {
                    copyRow("Secret", secret)
                    Text("Shown once.").font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
            if source == "linear" {
                SecureField("Signing secret from Linear", text: $pasted)
                Button(hook.secretSet ? "Replace secret" : "Save secret", icon: "check") { Task { await secret(pasted.trimmingCharacters(in: .whitespacesAndNewlines), reload: reload) } }
                    .disabled(busy || pasted.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            DisclosureGroup("How to set it up") {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Who can do it: \(help.who)").foregroundStyle(Theme.secondary)
                    ForEach(Array(help.steps.enumerated()), id: \.offset) { Text("\($0.offset + 1). \($0.element)") }
                    Text(help.note).foregroundStyle(Theme.secondary)
                }
                .font(Theme.small).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func copyRow(_ title: String, _ value: String) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Theme.small).foregroundStyle(Theme.secondary)
                Text(value).font(Theme.mono).textSelection(.enabled)
            }
            Spacer(minLength: 0)
            Button { Pasteboard.copy(value); session.show(.success, "Copied") } label: { Lucide("copy") }
                .buttonStyle(.quiet).help("Copy").accessibilityLabel("Copy \(title)")
        }
    }

    private func sync() async {
        syncing = true
        defer { syncing = false }
        do {
            let _: APIClient.Empty = try await session.client().send("POST", "/sync", body: ["source": source])
            session.didChangeData()
            await session.loadOverview()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func chooseLinks(_ value: String, reload: () async -> Void) async {
        do {
            let body = source == "clickup" ? LinkSettingBody(clickupLinks: value) : LinkSettingBody(linearLinks: value)
            let _: APIClient.Empty = try await session.client().send("PATCH", "/settings", body: body)
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func secret(_ value: String?, reload: () async -> Void) async {
        busy = true
        defer { busy = false }
        do {
            made = try await session.client().send("POST", "/webhooks/\(source)/secret", body: WebhookSecretBody(secret: value))
            // A secret pasted from the source is already known to whoever pasted it.
            if value != nil { made = nil; pasted = ""; session.show(.success, "Secret saved") }
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    private func create(reload: () async -> Void) async {
        busy = true
        defer { busy = false }
        do {
            made = try await session.client().send("POST", "/webhooks/\(source)/create", body: [String: String]())
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}


/// A client's retainer this period: the time logged for it in Biz and not yet on an invoice, as hours used, the share of the retainer and
/// whether that is ahead of, on or behind how far through the period it is.
struct RetainerSection: View {
    @Environment(AppSession.self) private var session
    var client: Client
    @State private var retainer: Retainer?

    var body: some View {
        // Only once Biz has given a figure: setting it up is in Edit.
        VStack(spacing: 0) {
            if let retainer, retainer.available, retainer.usedMinutes != nil, retainer.retainerMinutes != nil {
                GroupHeader(title: "Retainer", icon: "gauge")
                content.padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
                Hairline()
            }
        }
        .task(id: "\(session.revision)-\(client.retainerHours ?? 0)-\(client.retainerPeriod ?? "")") {
            retainer = try? await session.get("/clients/\(APIClient.segment(client.slug))/retainer") as Retainer
        }
    }

    @ViewBuilder private var content: some View {
        if let retainer, retainer.available, let used = retainer.usedMinutes, let total = retainer.retainerMinutes {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(Retainer.duration(used)).font(BrandFont.sized(22, .title2, weight: .semibold)).monospacedDigit()
                    Text("of \(Retainer.duration(total)) this \(retainer.periodName) (\(retainer.percent ?? 0)%)").font(Theme.small).foregroundStyle(Theme.secondary)
                    Spacer()
                    RetainerPaceChip(retainer: retainer)
                }
                ProgressBar(value: Double(used) / Double(max(total, 1)), tint: retainer.over == true ? Theme.danger : Theme.accent, height: 20,
                            marker: Double(retainer.elapsedPercent ?? 0) / 100, markerLabel: "Pace", label: "Retainer used",
                            valueText: "\(retainer.percent ?? 0) percent of the retainer used, \(retainer.elapsedPercent ?? 0) percent of the \(retainer.periodName) gone")
            }
            .help("Uninvoiced time in Biz. \(retainer.elapsedPercent ?? 0)% of the \(retainer.periodName) is gone; at this pace it ends at \(Retainer.duration(retainer.projectedMinutes ?? 0)).")
        }
    }
}
