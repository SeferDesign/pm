import SwiftUI

/// Needs My Attention: the open tasks that are overdue or in review, the longest overdue first, then the ones in review. The same answer as the
/// web app's page (`GET /tasks?attention=true`); the sidebar lists it only while there is something to show.
struct AttentionScreen: View {
    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Needs My Attention", subtitle: "Open tasks that are overdue or in review.") { EmptyView() }.syncToolbar()
            Divider().overlay(Theme.divider)
            Loaded(load: { session in
                try await session.get("/tasks", query: ["attention": "true", "today": Day.today(), "limit": "500"]) as [PMTask]
            }) { tasks, _ in
                ScrollView {
                    TaskSections(sections: [TaskSection(title: "Needs my attention", tasks: tasks, headerless: true)], empty: "Nothing is overdue or in review.")
                }
            }
        }
    }
}
