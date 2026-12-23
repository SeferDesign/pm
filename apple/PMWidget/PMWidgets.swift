import SeferBrand
import SwiftUI
import WidgetKit

@main
struct PMWidgets: WidgetBundle {
    /// The extension is a process of its own: the theme the app set is not shared.
    init() { Brand.use(.pm) }

    var body: some Widget {
        TodayWidget()
        PullRequestsWidget()
    }
}

struct SnapshotEntry: TimelineEntry {
    var date: Date
    var snapshot: WidgetSnapshot?
}

/// Both widgets read the same snapshot the app writes. The app reloads them when it has new data; the policy is only the backstop for
/// a long time with the app closed, and for the plan's next block to change as the day goes on.
struct SnapshotProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnapshotEntry { SnapshotEntry(date: .now, snapshot: .sample) }

    func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
        completion(SnapshotEntry(date: .now, snapshot: context.isPreview ? .sample : WidgetSnapshot.read()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
        completion(Timeline(entries: [SnapshotEntry(date: .now, snapshot: WidgetSnapshot.read())], policy: .after(.now.addingTimeInterval(15 * 60))))
    }
}

private enum Links {
    static let today = URL(string: "seferpm://today")!
    static let tasks = URL(string: "seferpm://tasks")!
    static func task(_ id: Int) -> URL { URL(string: "seferpm://task/\(id)") ?? today }
}

/// The local time in the planning zone's text form, which is how plan blocks are written.
private func localNow(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
    return formatter.string(from: date)
}

/// "9:30 AM" from "2026-12-12T09:30".
private func clock(_ local: String) -> String {
    let parser = DateFormatter()
    parser.calendar = Calendar(identifier: .gregorian)
    parser.locale = Locale(identifier: "en_US_POSIX")
    parser.dateFormat = "yyyy-MM-dd'T'HH:mm"
    guard let date = parser.date(from: local) else { return "" }
    return date.formatted(date: .omitted, time: .shortened)
}

private struct NoData: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("pm").font(BrandFont.heading)
            Text("Open pm once to load your tasks.").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground)
        }
        .widgetURL(Links.today)
    }
}

// MARK: Today

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PMToday", provider: SnapshotProvider()) { entry in
            TodayWidgetView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Today")
        .description("Today's plan and the next tasks: what is overdue, or planned or due today and tomorrow.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}

struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    var entry: SnapshotEntry

    /// Tasks shown; the next plan block takes a line when there is one.
    private var limit: Int {
        switch family {
        case .systemSmall: 2
        case .accessoryRectangular: 1
        default: 3
        }
    }

    var body: some View {
        if let snapshot = entry.snapshot {
            content(snapshot)
        } else {
            NoData()
        }
    }

    @ViewBuilder private func content(_ snapshot: WidgetSnapshot) -> some View {
        let next = snapshot.upcomingPlan(now: localNow(entry.date)).first
        let shown = Array(snapshot.items.prefix(limit))
        VStack(alignment: .leading, spacing: family == .accessoryRectangular ? 1 : 5) {
            HStack(spacing: 4) {
                Text("Today").font(BrandFont.heading)
                if snapshot.overdueCount > 0 {
                    Text("\(snapshot.overdueCount) overdue").font(BrandFont.tiny).foregroundStyle(Brand.danger)
                }
                Spacer(minLength: 0)
            }
            if let next {
                HStack(spacing: 4) {
                    Lucide("calendar", size: 11 * BrandFont.scale).foregroundStyle(Brand.mutedForeground)
                    Text("\(clock(next.start)) \(next.title)").font(BrandFont.tiny.weight(.medium)).lineLimit(1)
                    Spacer(minLength: 0)
                }
            }
            if shown.isEmpty && next == nil {
                Text("Nothing is overdue, or planned or due today or tomorrow.").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground)
            }
            ForEach(shown) { item in
                Link(destination: Links.task(item.id)) {
                    HStack(spacing: 4) {
                        Circle().fill(item.agentWaiting ? Brand.inProgress : item.overdue ? Brand.danger : Brand.subtleForeground).frame(width: 6, height: 6)
                        Text(item.title).font(BrandFont.tiny).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                }
            }
            if snapshot.items.count > shown.count && family != .accessoryRectangular {
                Text("+\(snapshot.items.count - shown.count) more").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground)
            }
            if family == .systemMedium {
                Spacer(minLength: 0)
                Text("Updated \(snapshot.updatedAt, style: .time)").font(BrandFont.tiny).foregroundStyle(Brand.subtleForeground)
            }
        }
        .widgetURL(Links.today)
    }
}

// MARK: Pull requests

struct PullRequestsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PMPullRequests", provider: SnapshotProvider()) { entry in
            PullRequestsWidgetView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Pull requests")
        .description("How many pull requests are open, and how many need something done.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

struct PullRequestsWidgetView: View {
    @Environment(\.widgetFamily) private var family
    var entry: SnapshotEntry

    var body: some View {
        if let pulls = entry.snapshot?.pullRequests {
            content(pulls)
        } else {
            NoData()
        }
    }

    private func destination(_ pulls: WidgetSnapshot.PullRequests) -> URL {
        pulls.items.first.map { Links.task($0.id) } ?? Links.tasks
    }

    @ViewBuilder private func content(_ pulls: WidgetSnapshot.PullRequests) -> some View {
        switch family {
        case .accessoryInline:
            Text("\(pulls.waiting) \(pulls.waiting == 1 ? "PR" : "PRs") waiting\(pulls.needAttention > 0 ? ", \(pulls.needAttention) need attention" : "")")
                .widgetURL(destination(pulls))
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) {
                    Text("\(pulls.waiting)").font(BrandFont.sized(20, .title2, weight: .semibold)).monospacedDigit()
                    Text("PRs").font(BrandFont.tiny)
                }
            }
            .widgetURL(destination(pulls))
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text("\(pulls.waiting) \(pulls.waiting == 1 ? "PR" : "PRs") waiting").font(BrandFont.heading)
                if pulls.needAttention > 0 {
                    Text("\(pulls.needAttention) need attention").font(BrandFont.tiny)
                } else if let first = pulls.items.first {
                    Text(first.title).font(BrandFont.tiny).lineLimit(1)
                }
            }
            .widgetURL(destination(pulls))
        default:
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(pulls.waiting)").font(BrandFont.title).monospacedDigit()
                    Text(pulls.waiting == 1 ? "PR waiting" : "PRs waiting").font(BrandFont.small).foregroundStyle(Brand.mutedForeground)
                    Spacer(minLength: 0)
                }
                if pulls.needAttention > 0 {
                    Text("\(pulls.needAttention) need attention").font(BrandFont.tiny.weight(.medium)).foregroundStyle(Brand.danger)
                } else if pulls.waiting > 0 {
                    Text("None need anything").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground)
                } else {
                    Text("No open pull requests").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground)
                }
                if family == .systemMedium {
                    ForEach(pulls.items.prefix(3)) { item in
                        Link(destination: Links.task(item.id)) {
                            HStack(spacing: 4) {
                                Circle().fill(item.problem == nil ? Brand.subtleForeground : Brand.danger).frame(width: 6, height: 6)
                                Text(item.title).font(BrandFont.tiny).lineLimit(1)
                                Spacer(minLength: 0)
                                if let problem = item.problem { Text(problem).font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground).lineLimit(1) }
                            }
                        }
                    }
                }
                Spacer(minLength: 0)
            }
            .widgetURL(destination(pulls))
        }
    }
}

#Preview("Today", as: .systemMedium) {
    TodayWidget()
} timeline: {
    SnapshotEntry(date: .now, snapshot: .sample)
    SnapshotEntry(date: .now, snapshot: nil)
}

#Preview("Pull requests", as: .systemSmall) {
    PullRequestsWidget()
} timeline: {
    SnapshotEntry(date: .now, snapshot: .sample)
}
