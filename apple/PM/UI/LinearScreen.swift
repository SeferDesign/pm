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
                PageTitle(title: "Linear", subtitle: "What your Linear accounts have, and whether pm follows it. Creating a project or client starts it tied to the Linear one.") {
                    Button { Task { await refresh(reload) } } label: { Label("Refresh", systemImage: "arrow.clockwise") }.buttonStyle(.quiet)
                }
                Divider().overlay(Theme.divider)
                if overview.connected {
                    Picker("Show", selection: $waitingOnly) {
                        Text("All").tag(false)
                        Text("Not in pm yet").tag(true)
                    }
                    .pickerStyle(.segmented).labelsHidden()
                    .padding(.horizontal, 14).padding(.vertical, 8)
                    Divider().overlay(Theme.divider)
                    list(overview)
                } else {
                    EmptyNote(text: "No Linear account is connected. Connect one on the web app's Accounts page.")
                    Spacer()
                }
            }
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
                Section {
                    if projects.isEmpty { EmptyNote(text: waitingOnly ? "Every Linear project is followed by a pm project." : "No projects.") }
                    ForEach(projects) { project in
                        projectRow(project, accounts: accountCount(overview))
                        Divider().overlay(Theme.divider)
                    }
                } header: { GroupHeader(title: "Projects", count: overview.projects.filter { !$0.pmProjects.isEmpty }.count) }
                Section {
                    if initiatives.isEmpty { EmptyNote(text: waitingOnly ? "Every Linear initiative is tied to a pm client." : "No initiatives. Some Linear plans do not have them.") }
                    ForEach(initiatives) { initiative in
                        initiativeRow(initiative, accounts: accountCount(overview))
                        Divider().overlay(Theme.divider)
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
                Button { creating = project } label: { Label("Create project", systemImage: "plus") }.buttonStyle(.quiet)
            } else {
                ForEach(project.pmProjects) { own in
                    Button { router.open(.project(own.ref)) } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "link").font(.system(size: 11)).foregroundStyle(Theme.success)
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
                        Image(systemName: "link").font(.system(size: 11)).foregroundStyle(Theme.success)
                        Circle().fill(Color(hex: client.color) ?? Theme.tertiary).frame(width: 7, height: 7)
                        Text(client.name).font(Theme.body)
                    }
                }
                .buttonStyle(.plain)
            } else {
                Button { Task { await createClient(initiative) } } label: { Label(busy ? "Creating…" : "Create client", systemImage: "plus") }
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
