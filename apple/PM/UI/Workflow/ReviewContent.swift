import SwiftUI
import SeferBrand

/// A week's review, the Week page's past week and the current week's "So far" step (SDC-281): the totals and each client's lists. A past week
/// has only what was done and what was planned in it and is still open (called "Not finished": pm does not keep what was under way then), the
/// current week all of them. (Drawn on its own by the snapshot test, since a snapshot does not draw a scroll view.)
struct ReviewContent: View {
    var review: WeeklyReview

    private var past: Bool { review.mode == WeekMode.past.rawValue }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                stat("Done", review.totals.finished)
                stat(past ? "Not finished" : "Slipped", review.totals.slipped, tint: Theme.danger)
                if !past {
                    stat("In progress", review.totals.active)
                    if review.totals.waiting > 0 { stat("Waiting", review.totals.waiting) }
                    stat("Coming up", review.totals.upcoming)
                }
            }
            .padding(.horizontal, 20).padding(.top, 12)
            if review.clients.isEmpty {
                EmptyNote(text: past ? "Nothing was finished, and nothing planned in this week is still open." : "Nothing finished, late, under way or coming up yet this week.")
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
                        TaskSection(title: past ? "Not finished" : "Slipped", tasks: client.slipped, tint: Theme.danger, icon: "circle-alert"),
                        TaskSection(title: "In progress", tasks: client.active, tint: Theme.accent, icon: "circle-dot"),
                        TaskSection(title: "Waiting", tasks: client.waiting, icon: "hourglass"),
                        TaskSection(title: "Coming up", tasks: client.upcoming, icon: "calendar-days")
                    ], showClient: false)
                }
            }
            Text(past ? "Not finished is anything planned or due in that week that is still open. Done counts tasks you finished through pm or that were completed since pm started watching."
                      : "Slipped is anything planned or due before today that is still open. Done counts tasks you finished through pm or that were completed since pm started watching.")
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
