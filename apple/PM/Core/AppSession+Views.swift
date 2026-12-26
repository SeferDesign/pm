import Foundation

// The Tasks page's saved views and the pinned projects, kept for the person at the server.

extension AppSession {
    /// Keeps the Tasks page's views (the whole list, as the server replaces it) and shows what it saved; a failure says so and keeps the old list.
    func saveViews(_ views: [SavedTaskView]) async -> Bool {
        do {
            let saved: TaskPreviewPreferences = try await client().send("PATCH", "/preferences", body: ["saved_views": views])
            if let kept = saved.savedViews { savedViews = kept }
            await loadViewCounts()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    func togglePin(_ id: Int) async {
        let was = pinnedProjectIDs
        pinnedProjectIDs = was.contains(id) ? was.filter { $0 != id } : was + [id]
        do {
            let saved: TaskPreviewPreferences = try await client().send("PATCH", "/preferences", body: ["pinned_projects": pinnedProjectIDs])
            pinnedProjectIDs = saved.pinnedProjects ?? pinnedProjectIDs
        } catch {
            pinnedProjectIDs = was
            show(.failure, error.localizedDescription)
        }
    }

    /// Reads how many tasks each view lists; a failure keeps what was last read.
    func loadViewCounts() async {
        guard let found: [SavedViewCount] = try? await get("/tasks/views", query: ["today": Day.today()]) else { return }
        keep(found)
    }

    func keep(_ counts: [SavedViewCount]) {
        viewCounts = Dictionary(counts.compactMap { item in item.count.map { (item.id, $0) } }, uniquingKeysWith: { first, _ in first })
    }

    func setHiddenWhenEmpty(_ id: String, _ hidden: Bool) async {
        _ = await saveViews(savedViews.map { view in
            var view = view
            if view.id == id { view.hideWhenEmpty = hidden }
            return view
        })
    }

    func renameView(_ id: String, to name: String) async -> Bool {
        await saveViews(savedViews.map { view in
            var view = view
            if view.id == id { view.name = name }
            return view
        })
    }

    func deleteView(_ view: SavedTaskView) async {
        if await saveViews(savedViews.filter { $0.id != view.id }) { show(.success, "Deleted \(view.name)") }
    }
}
