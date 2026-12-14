import SwiftUI

/// The screenshots on a task: the ones an agent sent in its thread (when no pull request was asked for) and the ones in the description of
/// its pull request, which GitHub signs for a few minutes, so they are read when the task opens. Shows nothing until there is one.
struct TaskPicturesSection: View {
    @Environment(AppSession.self) private var session
    var task: PMTask
    @State private var found: TaskPictures?

    var body: some View {
        Group {
            if let found, !found.pictures.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Divider().overlay(Theme.divider)
                    Text("Screenshots").font(Theme.heading)
                    ForEach(found.groups) { group in
                        VStack(alignment: .leading, spacing: 4) {
                            if let link = group.link.flatMap(URL.init(string:)), group.from == "pull_request" {
                                Link(destination: link) { Label(group.caption, icon: "images") }.foregroundStyle(Theme.accent)
                            } else {
                                Label(group.caption, icon: "images").foregroundStyle(Theme.secondary)
                            }
                            MarkdownView(source: group.pictures.map(\.markdown).joined(separator: "\n\n"), taskChips: false)
                        }
                        .font(Theme.small)
                    }
                    if let problem = found.problem {
                        Text("Could not read a pull request's pictures: \(problem)").font(Theme.small).foregroundStyle(Theme.secondary)
                    }
                }
                .accessibilityElement(children: .contain)
            }
        }
        .task(id: task.id) {
            found = nil
            found = try? await session.get("/tasks/\(task.id)/pictures") as TaskPictures
        }
    }
}
