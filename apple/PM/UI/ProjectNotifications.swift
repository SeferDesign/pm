import SwiftUI

/// On a project's page: which kinds of notification you skip for this project (the same choice as Settings → Notifications → Skip for a
/// project; it is yours alone, not the project's). Folded until opened; hidden when the server has no such setting or you have no
/// notification choices of your own (the shared token).
struct ProjectNotificationsSection: View {
    var project: Project
    @Environment(AppSession.self) private var session
    @State private var settings: NotificationSettings?
    @State private var folded = true

    var body: some View {
        Group {
            if let settings, let types = settings.projectEventTypes, !types.isEmpty {
                let skipped = settings.skipped(for: project.id)
                VStack(alignment: .leading, spacing: 0) {
                    GroupHeader(title: "Your notifications", count: skipped.isEmpty ? nil : skipped.count, icon: "bell", collapsed: $folded)
                    if !folded {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Tick what to skip for \(project.name). You still hear about everything else. This is your choice alone.")
                                .font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                            ForEach(types) { type in
                                Toggle(isOn: Binding(get: { skipped.contains(type.key) }, set: { on in
                                    var next = skipped.filter { $0 != type.key }
                                    if on { next.append(type.key) }
                                    Task { await save(next) }
                                })) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("Skip \(type.label.lowercased())")
                                        Text(type.description).font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                            }
                        }
                        .padding(.horizontal, 16).padding(.vertical, 8)
                    }
                    Divider().overlay(Theme.divider)
                }
            }
        }
        .task(id: session.revision) { settings = try? await session.get("/notifications/settings") }
    }

    /// Shows the change at once and sends it; the server's answer (or, if it refused, the old choices) replaces it.
    private func save(_ skipped: [String]) async {
        guard var next = settings else { return }
        let before = next
        var map = next.projectSkips ?? [:]
        map[String(project.id)] = skipped.isEmpty ? nil : skipped
        next.projectSkips = map
        settings = next
        do {
            settings = try await session.client().send("PATCH", "/notifications/settings", body: NotificationSettingsChange(projectSkips: [String(project.id): skipped]))
        } catch {
            settings = before
            session.show(.failure, error.localizedDescription)
        }
    }
}
