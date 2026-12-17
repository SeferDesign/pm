import SwiftUI

/// Every project and initiative the connected Linear accounts can see, and whether pm follows it: the same page as the web app's.
/// A Linear project not followed yet offers a new pm project that follows it; an initiative not tied to a client offers a new
/// client tied to it. Nothing is changed in Linear.
struct LinearScreen: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    @State private var waitingOnly = false
    @State private var creating: LinearProject?
    @State private var busy = false

    var body: some View {
        Loaded(load: { session in try await session.get("/linear/overview") as LinearOverview }) { overview, reload in
            VStack(spacing: 0) {
                PageTitle(title: "Linear") {
                    Button { Task { await refresh(reload) } } label: { Label("Refresh", icon: "rotate-cw") }.buttonStyle(.quiet)
                }
                Hairline()
                if overview.connected {
                    Picker("Show", selection: $waitingOnly) {
                        Text("All").tag(false)
                        Text("Not in pm yet").tag(true)
                    }
                    .pickerStyle(.segmented).labelsHidden()
                    .padding(.horizontal, 14).padding(.vertical, 8)
                    Hairline()
                    list(overview)
                } else {
                    EmptyNote(text: "No Linear account is connected. Connect one in the web app, under Connections, Accounts.")
                    Spacer()
                }
            }
            // Pulling down does what Refresh does: asks Linear again, rather than reading pm's last copy.
            .refreshable { await refresh(reload) }
        }
        .sheet(item: $creating) { project in
            ProjectFormView(seed: ProjectDraft(following: project)) { saved in
                router.open(.project("\(saved.clientSlug ?? "")/\(saved.slug)"))
            }
            .environment(session)
        }
    }

    private func list(_ overview: LinearOverview) -> some View {
        let projects = overview.projects.filter { !waitingOnly || $0.pmProjects.isEmpty }
        let initiatives = overview.initiatives.filter { !waitingOnly || $0.client == nil }
        return ScrollView {
            LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                if let problem = overview.problems?.first { Text(problem).font(Theme.small).foregroundStyle(Theme.danger).padding(14).frame(maxWidth: .infinity, alignment: .leading) }
                if let limits = overview.limits, !limits.isEmpty {
                    Section {
                        ForEach(limits) { workspace in
                            LinearLimitsRow(workspace: workspace, showAccount: limits.count > 1)
                            Hairline()
                        }
                    } header: { GroupHeader(title: "Limits", count: nil, icon: "gauge") }
                }
                Section {
                    if projects.isEmpty { EmptyNote(text: waitingOnly ? "Every Linear project is followed by a pm project." : "No projects.") }
                    ForEach(projects) { project in
                        projectRow(project, accounts: accountCount(overview))
                        Hairline()
                    }
                } header: { GroupHeader(title: "Projects", count: overview.projects.filter { !$0.pmProjects.isEmpty }.count) }
                Section {
                    if initiatives.isEmpty { EmptyNote(text: waitingOnly ? "Every Linear initiative is tied to a pm client." : "No initiatives. Some Linear plans do not have them.") }
                    ForEach(initiatives) { initiative in
                        initiativeRow(initiative, accounts: accountCount(overview))
                        Hairline()
                    }
                } header: { GroupHeader(title: "Initiatives", count: overview.initiatives.filter { $0.client != nil }.count) }
            }
        }
    }

    /// More than one account sees things: then each row says which.
    private func accountCount(_ overview: LinearOverview) -> Int {
        Set(overview.projects.map { $0.accountId ?? 0 } + overview.initiatives.map { $0.accountId ?? 0 }).count
    }

    private func projectRow(_ project: LinearProject, accounts: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                SourceLogo(source: "linear")
                Text(project.name).font(Theme.body.weight(.medium)).lineLimit(2)
                if let status = project.status { Chip(status, tint: project.finished ? Theme.tertiary : Theme.secondary) }
                Spacer(minLength: 0)
            }
            let meta = [project.teams.map(\.key).joined(separator: ", "),
                        project.initiatives.isEmpty ? "" : "In " + project.initiatives.map(\.name).joined(separator: ", "),
                        accounts > 1 ? project.account ?? "" : ""].filter { !$0.isEmpty }
            if !meta.isEmpty { Text(meta.joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.secondary) }
            if project.pmProjects.isEmpty {
                if !project.viaTeam.isEmpty {
                    Text("Read through its team by " + project.viaTeam.map(\.name).joined(separator: ", ")).font(Theme.small).foregroundStyle(Theme.secondary)
                }
                Button { creating = project } label: { Label("Create project", icon: "plus") }.buttonStyle(.quiet)
            } else {
                ForEach(project.pmProjects) { own in
                    Button { router.open(.project(own.ref)) } label: {
                        HStack(spacing: 6) {
                            Lucide("link-2", size: 11).foregroundStyle(Theme.success)
                            Text(own.name).font(Theme.body)
                            if let client = own.clientName { Text(client).font(Theme.small).foregroundStyle(Theme.secondary) }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func initiativeRow(_ initiative: LinearInitiative, accounts: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                SourceLogo(source: "linear")
                Text(initiative.name).font(Theme.body.weight(.medium)).lineLimit(2)
                if let status = initiative.status { Chip(status, tint: status == "Completed" ? Theme.tertiary : Theme.secondary) }
                Spacer(minLength: 0)
            }
            Text(([initiative.projectCount == 1 ? "1 project" : "\(initiative.projectCount) projects"] + (accounts > 1 ? [initiative.account ?? ""] : [])).filter { !$0.isEmpty }.joined(separator: " · "))
                .font(Theme.small).foregroundStyle(Theme.secondary)
            if let client = initiative.client {
                Button { router.open(.client(client.slug)) } label: {
                    HStack(spacing: 6) {
                        Lucide("link-2", size: 11).foregroundStyle(Theme.success)
                        Circle().fill(Color(hex: client.color) ?? Theme.tertiary).frame(width: 7, height: 7)
                        Text(client.name).font(Theme.body)
                    }
                }
                .buttonStyle(.hover)
            } else {
                Button { Task { await createClient(initiative) } } label: { Label(busy ? "Creating…" : "Create client", icon: "plus") }
                    .buttonStyle(.quiet).disabled(busy)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func refresh(_ reload: @escaping () async -> Void) async {
        let _: LinearOverview? = try? await session.get("/linear/overview", query: ["refresh": "true"])
        await reload()
    }

    private func createClient(_ initiative: LinearInitiative) async {
        busy = true
        defer { busy = false }
        do {
            let made: Client = try await session.client().send("POST", "/clients", body: LinearClientBody(
                name: initiative.name, linearInitiative: .init(id: initiative.id, name: initiative.name, url: initiative.url)))
            session.didChangeData()
            session.show(.success, "Added \(made.name), tied to \(initiative.name)")
            router.open(.client(made.slug))
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// A workspace's plan and how full its issue limit is, with Linear's other limits folded under it.
private struct LinearLimitsRow: View {
    var workspace: LinearWorkspaceLimits
    var showAccount: Bool
    @State private var showQuotas = false

    private var tint: Color {
        switch workspace.level {
        case .ok: Theme.accent
        case .near: Theme.inProgress
        case .full: Theme.danger
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                SourceLogo(source: "linear")
                Text(workspace.workspace).font(Theme.body.weight(.medium)).lineLimit(2)
                Chip("\(workspace.planName) plan")
                Spacer(minLength: 0)
            }
            if let limit = workspace.issueLimit, let fraction = workspace.fraction, let left = workspace.left {
                HStack(alignment: .firstTextBaseline) {
                    Text("\(workspace.issueCount) of \(limit) open issues").font(Theme.body)
                    Spacer(minLength: 8)
                    // Never by color alone: a full workspace says so, a near one counts what is left.
                    if workspace.level == .full {
                        Label("At the limit", icon: "triangle-alert").font(Theme.small).foregroundStyle(tint)
                    } else {
                        Text("\(left) left").font(Theme.small).foregroundStyle(workspace.level == .near ? tint : Theme.secondary)
                    }
                }
                GeometryReader { proxy in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Theme.hover)
                        Capsule().fill(tint).frame(width: proxy.size.width * fraction)
                    }
                }
                .frame(height: 6)
                .accessibilityElement()
                .accessibilityLabel("\(workspace.workspace) open issues")
                .accessibilityValue("\(workspace.issueCount) of \(limit)")
                Text("Archived issues do not count." + (workspace.issuesCreated.map { " \($0) made in all." } ?? ""))
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                Text((workspace.issueCount == 1 ? "1 open issue" : "\(workspace.issueCount) open issues") + ". This plan has no issue limit.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
            if showAccount, let account = workspace.account { Text(account).font(Theme.small).foregroundStyle(Theme.secondary) }
            if !workspace.quotas.isEmpty {
                Button { showQuotas.toggle() } label: {
                    Label("Other limits (\(workspace.quotas.count))", icon: showQuotas ? "chevron-down" : "chevron-right")
                }
                .buttonStyle(.quiet)
                if showQuotas {
                    ForEach(workspace.quotas) { quota in
                        HStack(alignment: .firstTextBaseline) {
                            Text(quota.name).font(Theme.small)
                            Text(quota.scopeLabel).font(Theme.tiny).foregroundStyle(Theme.tertiary)
                            Spacer(minLength: 8)
                            Text(Int(quota.limit).formatted()).font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit()
                        }
                    }
                }
            }
            if let note = workspace.note { Text("Other limits could not be read: \(note)").font(Theme.small).foregroundStyle(Theme.secondary) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
