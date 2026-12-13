import SwiftUI

/// The weekly review: every client's week in one place, what got done, what slipped, what is under way and what is coming up.
/// The same answer as the web app's Review page and `pm review`.
struct ReviewScreen: View {
    @Environment(AppSession.self) private var session
    @State private var days = 7

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Weekly review") {
                HStack(spacing: 10) {
                    Picker("Period", selection: $days) {
                        Text("7 days").tag(7)
                        Text("14 days").tag(14)
                        Text("30 days").tag(30)
                    }
                    .pickerStyle(.segmented).labelsHidden().fixedSize()
                    Button { Task { await copy() } } label: { Label("Copy", icon: "clipboard").labelStyle(.titleAndIcon) }
                        .buttonStyle(.quiet)
                }
            }
            Divider().overlay(Theme.divider)
            Loaded(load: { [days] session in
                try await session.get("/review", query: ["days": String(days), "today": Day.today()]) as WeeklyReview
            }) { review, _ in
                ScrollView { ReviewContent(review: review) }
            }
            .id(days)
        }
    }

    private func copy() async {
        do {
            let review: WeeklyReview = try await session.get("/review", query: ["days": String(days), "today": Day.today()])
            Pasteboard.copy(review.markdown)
            session.show(.success, "Copied the review")
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// The totals and each client's lists (drawn on its own by the snapshot test, since a snapshot does not draw a scroll view).
struct ReviewContent: View {
    var review: WeeklyReview

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                stat("Done", review.totals.finished)
                stat("Slipped", review.totals.slipped, tint: Theme.danger)
                stat("In progress", review.totals.active)
                if review.totals.waiting > 0 { stat("Waiting", review.totals.waiting) }
                stat("Coming up", review.totals.upcoming)
            }
            .padding(.horizontal, 20).padding(.top, 12)
            if review.clients.isEmpty {
                EmptyNote(text: "Nothing finished, late, under way or coming up in this time. Sync, or look further back.")
            }
            ForEach(review.clients) { client in
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 8) {
                        Circle().fill(Color(hex: client.color) ?? Theme.tertiary).frame(width: 9, height: 9)
                        Text(client.name).font(Theme.heading).foregroundStyle(Theme.primary)
                    }
                    .padding(.horizontal, 20).padding(.vertical, 8)
                    TaskSections(sections: [
                        TaskSection(title: "Done", tasks: client.finished, tint: Theme.success, icon: "circle-check"),
                        TaskSection(title: "Slipped", tasks: client.slipped, tint: Theme.danger, icon: "circle-alert"),
                        TaskSection(title: "In progress", tasks: client.active, tint: Theme.accent, icon: "circle-dot"),
                        TaskSection(title: "Waiting", tasks: client.waiting, icon: "hourglass"),
                        TaskSection(title: "Coming up", tasks: client.upcoming, icon: "calendar-days")
                    ], showClient: false)
                }
            }
            Text("Slipped is anything planned or due before today that is still open. Done counts tasks you finished through pm or that were completed since pm started watching.")
                .font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 20).padding(.bottom, 16)
        }
    }

    private func stat(_ label: String, _ value: Int, tint: Color = Theme.primary) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(value)").font(Theme.title).foregroundStyle(value > 0 ? tint : Theme.primary)
            Text(label).font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 8).stroke(Theme.divider))
    }
}
