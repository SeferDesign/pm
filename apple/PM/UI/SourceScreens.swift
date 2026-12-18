import SwiftUI

// The web app's Connections page: the sources tasks come from, and the accounts connected to them, as two tabs.

// MARK: Connections

struct ConnectionsScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        @Bindable var router = router
        VStack(spacing: 0) {
            PageTitle(title: "Connections") {
                if router.connectionsTab == .sources {
                    Button { Task { await session.sync() } } label: { Label("Sync now", icon: "refresh-cw") }.buttonStyle(.quiet)
                }
            }
            Picker("Show", selection: $router.connectionsTab) {
                ForEach(ConnectionsTab.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented).labelsHidden()
            .padding(.horizontal, 20).padding(.bottom, 12)
            Hairline()
            switch router.connectionsTab {
            case .sources: SourcesScreen()
            case .accounts: AccountsScreen()
            }
        }
    }
}

struct SourcesScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        Loaded(load: { session in
            SourcesData(runs: try await session.get("/sync") as [SyncRun], webhooks: (try? await session.get("/webhooks") as WebhookList)?.webhooks ?? [])
        }) { data, _ in
            let runs = data.runs
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(runs) { run in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Lucide(run.ok ? "circle-check" : "triangle-alert").foregroundStyle(run.ok ? Theme.success : Theme.danger)
                                Text(run.source.capitalized).font(Theme.body.weight(.medium))
                                Spacer()
                                Text("\(run.itemCount ?? 0) items").font(Theme.small).foregroundStyle(Theme.secondary)
                            }
                            if let problems = run.problems, !problems.isEmpty {
                                ForEach(problems, id: \.scope) { problem in
                                    Text("\(problem.name ?? problem.scope): \(problem.message ?? "failed")").font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled)
                                }
                            } else if let message = run.message, !message.isEmpty {
                                Text(message).font(Theme.small).foregroundStyle(run.ok ? Theme.secondary : Theme.danger).textSelection(.enabled)
                            }
                            if let hook = data.webhooks.first(where: { $0.source == run.source }) {
                                Text("Live updates: \(hook.stateText)").font(Theme.small).foregroundStyle(hook.live ? Theme.success : Theme.secondary)
                            }
                            if let allowance = run.allowanceText {
                                Text("API allowance: \(allowance)").font(Theme.small).foregroundStyle(Theme.secondary)
                            }
                            // Linear's projects and initiatives, and whether pm follows them, are a page of their own.
                            if run.source == "linear" {
                                Button { router.push(.linear) } label: { Label("Projects and Initiatives", icon: "link-2") }.buttonStyle(.quiet)
                            }
                        }
                        .padding(14)
                        Hairline()
                    }
                }
            }
        }
    }
}

struct AccountsScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(\.openURL) private var openURL
    @State private var deleting: Account?
    @State private var busy: Int?

    var body: some View {
        Loaded(load: { session in try await session.get("/accounts") as Accounts }) { accounts, reload in
            ScrollView {
                if accounts.accounts.isEmpty { EmptyNote(text: "No accounts connected. Connect one in the web app, under Connections, Accounts.") }
                LazyVStack(spacing: 0) {
                    ForEach(accounts.accounts) { account in
                        row(account, reload: reload)
                        Hairline()
                    }
                }
            }
            .confirmationDialog("Delete \(deleting?.login ?? "this account")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
                Button("Delete account", role: .destructive) {
                    if let account = deleting { Task { await remove(account, reload: reload) } }
                }
            } message: {
                Text("pm forgets it, and projects pinned to it go back to using any account. This does not revoke its access at \(deleting?.provider.capitalized ?? "the provider").")
            }
        }
    }

    private func row(_ account: Account, reload: @escaping () async -> Void) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Chip(account.provider.capitalized)
                Text(account.login).font(Theme.body.weight(.medium))
                if let name = account.name, name != account.login { Text(name).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                Spacer()
                statusChip(account)
            }
            if account.state == .needsReconnect, let message = account.statusMessage {
                Text(message).font(Theme.small).foregroundStyle(Theme.danger)
            } else if account.state == .disabled {
                Text("pm is not using this account. Enable it to test it and start using it again.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            // What you use this Google account for: yours alone, so two accounts can serve email while one serves calendars.
            if account.provider == "google", account.state != .disabled, let use = session.googleAccounts.first(where: { $0.accountId == account.id }) {
                HStack(spacing: 16) {
                    Text("Use for you:").font(Theme.small).foregroundStyle(Theme.secondary)
                    Toggle("Calendar", isOn: Binding(get: { use.calendar }, set: { on in Task { await session.setGoogleUse(use, calendar: on) } }))
                    Toggle("Email", isOn: Binding(get: { use.email }, set: { on in Task { await session.setGoogleUse(use, email: on) } }))
                }
            }
            // Wraps under the name on a phone.
            FlowLayout(spacing: 4) {
                Button { Task { await check(account, reload: reload) } } label: { Label("Check", icon: "shield-check") }.buttonStyle(.quiet)
                Button { Task { await reconnect() } } label: { Label("Reconnect", icon: "refresh-cw") }.buttonStyle(.quiet)
                Button { Task { await toggle(account, reload: reload) } } label: { Label(account.disabled == true ? "Enable" : "Disable", icon: account.disabled == true ? "power" : "power-off") }.buttonStyle(.quiet)
                Button { deleting = account } label: { Lucide("trash-2") }.buttonStyle(.quiet).help("Delete").accessibilityLabel("Delete \(account.login)")
            }
            .disabled(busy == account.id)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    @ViewBuilder private func statusChip(_ account: Account) -> some View {
        switch account.state {
        case .connected: Chip("Connected", icon: "circle-check", tint: Theme.success)
        case .needsReconnect: Chip("Needs reconnecting", icon: "triangle-alert", tint: Theme.danger)
        case .disabled: Chip("Disabled", icon: "ban")
        case .notChecked: Chip("Not checked yet", icon: "circle-dashed")
        }
    }

    private func check(_ account: Account, reload: () async -> Void) async {
        busy = account.id
        defer { busy = nil }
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

    /// Off keeps the account but stops pm using it. On tests it first; one that no longer works stays off, and signing in again (on the web app) turns it on.
    private func toggle(_ account: Account, reload: () async -> Void) async {
        busy = account.id
        defer { busy = nil }
        do {
            if account.disabled != true {
                let _: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/disable")
                session.show(.success, "Disabled \(account.login)")
            } else {
                let result: AccountCheck = try await session.client().send("POST", "/accounts/\(account.id)/enable")
                if result.working == true {
                    session.show(.success, "Enabled \(account.login)")
                } else {
                    session.show(.failure, "\(account.login) no longer works. Reconnect it in the web app, under Connections, Accounts.")
                    await reload()
                    await reconnect()
                    return
                }
            }
            session.didChangeData()
            await reload()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }

    /// Signing in to an account happens in the browser: the provider sends it back to the web app, not to this one.
    private func reconnect() async {
        guard let web = await session.webURL(), let url = URL(string: "\(web)/connections/accounts") else {
            session.show(.failure, "pm does not know the web app's address. Set PUBLIC_APP_URL on the server")
            return
        }
        openURL(url)
    }

    private func remove(_ account: Account, reload: () async -> Void) async {
        do {
            let _: APIClient.Empty = try await session.client().send("DELETE", "/accounts/\(account.id)")
            session.show(.success, "Deleted \(account.login)")
            session.didChangeData()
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
                    Text(Retainer.duration(used)).font(.system(size: 22, weight: .semibold)).monospacedDigit()
                    Text("of \(Retainer.duration(total)) this \(retainer.periodName) (\(retainer.percent ?? 0)%)").font(Theme.small).foregroundStyle(Theme.secondary)
                    Spacer()
                    RetainerPaceChip(retainer: retainer)
                }
                PaceBar(fill: Double(used) / Double(max(total, 1)), elapsedPercent: retainer.elapsedPercent ?? 0, tint: retainer.over == true ? Theme.danger : Theme.accent)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(retainer.percent ?? 0) percent of the retainer used, \(retainer.elapsedPercent ?? 0) percent of the \(retainer.periodName) gone")
                Text("\(retainer.elapsedPercent ?? 0)% of the \(retainer.periodName) is gone, so about \(Retainer.duration(retainer.expectedMinutes ?? 0)) is where it should be. At this pace the \(retainer.periodName) ends at \(Retainer.duration(retainer.projectedMinutes ?? 0)). Time logged in Biz and not yet on an invoice.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
        } else if let retainer {
            Text("\(client.retainerHours.map { String(format: "%g", $0) } ?? "")h a \(retainer.periodName). \(retainer.reason ?? "Biz could not say").").font(Theme.small).foregroundStyle(Theme.secondary)
        } else {
            ProgressView().controlSize(.small)
        }
    }
}


/// A bar with a "Pace" line over it at how far through the period (a retainer's, or one of Claude's limit windows) it is: the filled share
/// (0 to 1) should reach the line.
struct PaceBar: View {
    var fill: Double
    var elapsedPercent: Int
    var tint: Color
    var barHeight: CGFloat = 20
    /// False for the Clients list's slim bar: just the pace line, no "Pace" label (a chip beside it says behind, on or ahead).
    var labelled = true

    private var labelHeight: CGFloat { labelled ? 16 : 0 }
    /// How far the pace line reaches past the bar.
    private var overhang: CGFloat { labelled ? 8 : 4 }

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width
            let filled = width * min(max(CGFloat(fill), 0), 1)
            let x = width * min(max(CGFloat(elapsedPercent) / 100, 0), 1)
            ZStack(alignment: .topLeading) {
                Capsule().fill(Theme.selected).frame(height: barHeight).offset(y: labelHeight)
                Capsule().fill(tint).frame(width: filled, height: barHeight).offset(y: labelHeight)
                if labelled {
                    Text("Pace").font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.primary).fixedSize()
                        .position(x: min(max(x, 14), width - 14), y: labelHeight / 2 - 1)
                }
                Rectangle().fill(Theme.canvas).frame(width: 4, height: barHeight + overhang)
                    .position(x: x, y: labelHeight + barHeight / 2 - (labelled ? 2 : 0))
                Rectangle().fill(Theme.primary).frame(width: 2, height: barHeight + overhang)
                    .position(x: x, y: labelHeight + barHeight / 2 - (labelled ? 2 : 0))
            }
        }
        .frame(height: labelHeight + barHeight + (labelled ? 2 : overhang))
    }
}
