import SwiftUI
import SeferUI
import SeferBrand

// What a project's row and page offer without opening its form.

extension Project {
    /// Its address in the app: client/project.
    var ref: String { "\(clientSlug ?? "")/\(slug)" }
}

extension AppSession {
    /// Changes a few of a project's settings.
    func changeProject(_ id: Int, _ changes: [String: JSONValue]) async {
        do {
            let _: Project = try await client().send("PATCH", "/projects/\(id)", body: changes)
            didChangeData()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    func copySummary(_ slug: String) async {
        do {
            let result: ClientSummary = try await get("/clients/\(slug)/summary")
            Pasteboard.copy(result.markdown)
            show(.success, "Copied the week's summary")
            await markUpdateSent(slug)
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// Ends a client's pause or hand-off.
    func resume(client slug: String) async {
        do {
            let _: APIClient.Empty = try await client().send("POST", "/workflows/client-pause/\(slug)/resume", body: [String: JSONValue]())
            didChangeData()
            show(.success, "Resumed")
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}

/// Pause, Resume, Mark done and Reopen: whichever fit where the project stands.
struct ProjectStatusSection: View {
    @Environment(AppSession.self) private var session
    var project: Project

    var body: some View {
        let status = project.status ?? "active"
        Section {
            if status == "active" { Button("Pause", icon: "circle-pause") { set("paused") } }
            if status == "paused" { Button("Resume", icon: "play") { set("active") } }
            if status == "done" { Button("Reopen", icon: "rotate-ccw") { set("active") } } else { Button("Mark done", icon: "circle-check") { set("done") } }
        }
    }

    private func set(_ status: String) { Task { await session.changeProject(project.id, ["status": .string(status)]) } }
}

/// A project row's right-click.
struct ProjectMenu: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    var project: Project
    var edit: () -> Void

    var body: some View {
        items.menuIcons()
    }

    @ViewBuilder private var items: some View {
        Section {
            Button("New task", icon: "plus") { router.startNewTask(client: project.clientSlug, projectId: project.id) }
            ForEach(QuickLinks.build(for: [project])) { link in
                Link(destination: SourceLinks.destination(for: link.url, source: link.source)) { Label("Open \(link.label) in \(TaskSource.name(link.source))", source: link.source) }
            }
        }
        Section {
            Button("Edit", icon: "pencil", action: edit)
            Button(session.pinnedProjectIDs.contains(project.id) ? "Unpin from sidebar" : "Pin to sidebar", icon: session.pinnedProjectIDs.contains(project.id) ? "pin-off" : "pin") {
                Task { await session.togglePin(project.id) }
            }
        }
        ProjectStatusSection(project: project)
    }
}
