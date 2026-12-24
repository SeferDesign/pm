import SwiftUI
import SeferUI
import SeferBrand

// The web app's Sources pages: a list of the sources tasks come from (and pm agent), each opening a page of its own.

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

private struct SourceStateChip: View {
    var configured: Bool
    var run: SyncRun?

    var body: some View {
        if !configured { Chip("Not set up", icon: "circle-dashed", tint: Theme.inProgress) }
        else if run?.ok == false { Chip("Problem", icon: "triangle-alert", tint: Theme.danger) }
        else { Chip("Ready", icon: "circle-check", tint: Theme.success) }
    }
}

private nonisolated struct SourcesData: Sendable {
    var session: SourceSession
    var runs: [SyncRun]
    var agent: AgentStatus?

    static func read(_ session: AppSession) async throws -> SourcesData {
        async let flags: SourceSession = session.get("/session")
        async let runs: [SyncRun] = session.get("/sync")
        async let agent: AgentStatus? = try? session.get("/agent")
        return try await SourcesData(session: flags, runs: runs, agent: agent)
    }
}

private func synced(_ run: SyncRun?) -> String {
    guard let run else { return "Not synced yet" }
    let count = run.itemCount ?? 0
    let tasks = "\(count) \(count == 1 ? "task" : "tasks")"
    guard let moment = run.finishedAt.flatMap(ISO8601DateFormatter.moment) else { return tasks }
    return "Synced \(moment.formatted(.relative(presentation: .named))) · \(tasks)"
}

private func seen(_ agent: AgentStatus?) -> String {
    guard let moment = agent?.seenAt.flatMap(ISO8601DateFormatter.moment) else { return "Never seen" }
    return "Last seen \(moment.formatted(.relative(presentation: .named)))" + (agent?.host.map { " on \($0)" } ?? "")
}

private func standbyNote(_ agent: AgentStatus?) -> String {
    guard let standby = agent?.standby, standby.online, let host = standby.host else { return "" }
    return " · standby on \(host)"
}

struct SourcesScreen: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Sources") {
                Button { Task { await session.sync() } } label: { Label("Sync all", icon: "refresh-cw") }.buttonStyle(.quiet)
            }
            Hairline()
            Loaded(load: SourcesData.read) { data, _ in
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(TaskSource.all, id: \.self) { source in
                            let run = data.runs.first { $0.source == source }
                            ConnectionRow(destination: .source(source), title: TaskSource.name(source), detail: synced(run)) {
                                SourceLogo(source: source, size: 20)
                            } status: {
                                SourceStateChip(configured: data.session.sources[source] ?? false, run: run)
                            }
                        }
                        ConnectionRow(destination: .source("agent"), title: "pm agent", detail: seen(data.agent) + standbyNote(data.agent)) {
                            Lucide("bot", size: 20).foregroundStyle(Theme.secondary)
                        } status: {
                            if data.agent?.online == true { Chip("Running", icon: "circle-check", tint: Theme.success) }
                            else { Chip("Not running", icon: "triangle-alert", tint: Theme.inProgress) }
                        }
                    }
                }
            }
        }
    }
}

/// One source's page, or pm agent's.
struct SourceScreen: View {
    var source: String

    var body: some View {
        if source == "agent" { AgentSourcePage() } else { SourcePage(source: source) }
    }
}

private struct AgentSourcePage: View {
    var body: some View {
        VStack(spacing: 0) {
            PageTitle("pm agent", subtitle: "Runs agents, the terminal and the editor on your Mac.")
            Hairline()
            Loaded(load: SourcesData.read) { data, _ in
                Form {
                    Section("Status") {
                        LabeledContent(data.agent?.online == true ? "Running" : "Not running", value: seen(data.agent))
                        if let standby = data.agent?.standby {
                            LabeledContent("Standby" + (standby.host.map { " on \($0)" } ?? ""), value: standby.online ? "Ready" : "Not running")
                        }
                        if data.agent?.seenAt == nil { Text("Install with `pm agent install`.").font(Theme.small).foregroundStyle(Theme.secondary) }
                    }
                    // The same choices as Settings → Apps and Agents.
                    AgentAppSection()
                }
                .pageForm()
            }
        }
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
                Text(synced(run)).font(Theme.body)
                Spacer()
                SourceStateChip(configured: configured, run: run)
            }
            if !configured { Text("Connect a \(name) account, then add to it from a project.").font(Theme.small).foregroundStyle(Theme.secondary) }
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
            Text("In the web app.").font(Theme.small).foregroundStyle(Theme.secondary)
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
        VStack(spacing: 0) {
            GroupHeader(title: "Retainer", icon: "gauge")
            content.padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
            Hairline()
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
                Text("\(retainer.elapsedPercent ?? 0)% of the \(retainer.periodName) is gone, so about \(Retainer.duration(retainer.expectedMinutes ?? 0)) is where it should be. At this pace the \(retainer.periodName) ends at \(Retainer.duration(retainer.projectedMinutes ?? 0)). Uninvoiced time in Biz.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
        } else if let retainer {
            Text("\(client.retainerHours.map { String(format: "%g", $0) } ?? "")h a \(retainer.periodName). \(retainer.reason ?? "Biz could not say").").font(Theme.small).foregroundStyle(Theme.secondary)
        } else {
            ProgressView().controlSize(.small)
        }
    }
}
