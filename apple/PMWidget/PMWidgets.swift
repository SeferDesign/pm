import SwiftUI
import WidgetKit

@main
struct PMWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
    }
}

struct TodayEntry: TimelineEntry {
    var date: Date
    var snapshot: WidgetSnapshot?
}

struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodayEntry { TodayEntry(date: .now, snapshot: .sample) }

    func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
        completion(TodayEntry(date: .now, snapshot: context.isPreview ? .sample : WidgetSnapshot.read()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
        // The app reloads this when it has new tasks; this is only the backstop for a long time with the app closed.
        completion(Timeline(entries: [TodayEntry(date: .now, snapshot: WidgetSnapshot.read())], policy: .after(.now.addingTimeInterval(30 * 60))))
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PMToday", provider: TodayProvider()) { entry in
            TodayWidgetView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Today")
        .description("What is overdue, or planned or due today and tomorrow.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}

struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    var entry: TodayEntry

    private var limit: Int {
        switch family {
        case .systemSmall: 3
        case .accessoryRectangular: 2
        default: 4
        }
    }

    var body: some View {
        if let snapshot = entry.snapshot {
            content(snapshot)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text("pm").font(.headline)
                Text("Open pm once to load today's tasks.").font(.caption).foregroundStyle(.secondary)
            }
            .widgetURL(URL(string: "seferpm://today"))
        }
    }

    @ViewBuilder private func content(_ snapshot: WidgetSnapshot) -> some View {
        let shown = Array(snapshot.items.prefix(limit))
        VStack(alignment: .leading, spacing: family == .accessoryRectangular ? 1 : 5) {
            HStack(spacing: 4) {
                Text("Today").font(.headline)
                if snapshot.overdueCount > 0 {
                    Text("\(snapshot.overdueCount) overdue").font(.caption2).foregroundStyle(.red)
                }
                Spacer(minLength: 0)
            }
            if shown.isEmpty {
                Text("Nothing is overdue, or planned or due today or tomorrow.").font(.caption).foregroundStyle(.secondary)
            }
            ForEach(shown) { item in
                Link(destination: URL(string: "seferpm://task/\(item.id)") ?? URL(string: "seferpm://today")!) {
                    HStack(spacing: 4) {
                        Circle().fill(item.agentWaiting ? Color.orange : item.overdue ? Color.red : Color.secondary.opacity(0.5)).frame(width: 6, height: 6)
                        Text(item.title).font(.caption).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                }
            }
            if snapshot.items.count > shown.count {
                Text("+\(snapshot.items.count - shown.count) more").font(.caption2).foregroundStyle(.secondary)
            }
            if family != .accessoryRectangular {
                Spacer(minLength: 0)
                Text("Updated \(snapshot.updatedAt, style: .time)").font(.caption2).foregroundStyle(.tertiary)
            }
        }
        .widgetURL(URL(string: "seferpm://today"))
    }
}

#Preview(as: .systemMedium) {
    TodayWidget()
} timeline: {
    TodayEntry(date: .now, snapshot: .sample)
    TodayEntry(date: .now, snapshot: nil)
}
