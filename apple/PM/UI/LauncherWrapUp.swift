import SwiftUI

/// The launcher's lines for merged work to wrap up, built from the tasks Needs Me already holds (no request of their own).
extension LauncherItem {
    /// The empty state's "To wrap up" section: one line to the list, then the first few tasks. Nothing at zero.
    static func toWrapUp(_ tasks: [PMTask]) -> [LauncherItem] {
        guard !tasks.isEmpty else { return [] }
        let count = tasks.count
        let summary = LauncherItem(id: "wrap-up-summary", section: "To wrap up", title: "\(count) merged \(count == 1 ? "PR" : "PRs") to wrap up",
                                   subtitle: tasks.prefix(2).map(\.title).joined(separator: " · "), icon: "package-check", tint: Theme.accent, kind: .command(.goTo(.prWrapUp)))
        return [summary] + tasks.prefix(3).map { task in
            LauncherItem(id: "wrap-up-\(task.id)", section: "To wrap up", title: "Wrap up \(task.title)",
                         subtitle: [task.clientName, task.projectName].compactMap { $0 }.joined(separator: " · ").nilIfEmpty, icon: "package-check", kind: .command(.wrapUp(task)))
        }
    }

    /// While typing: merged work whose title, client or project matches.
    static func wrapUpMatches(_ tasks: [PMTask], _ text: String) -> [LauncherItem] {
        tasks.filter { [$0.title, $0.clientName, $0.projectName].compactMap { $0 }.joined(separator: " ").lowercased().contains(text) }.prefix(5).map { task in
            LauncherItem(id: "wrap-up-\(task.id)", section: "Wrap up", title: "Wrap up \(task.title)", subtitle: "Merged PR", icon: "package-check", tint: Theme.accent, kind: .command(.wrapUp(task)))
        }
    }
}
