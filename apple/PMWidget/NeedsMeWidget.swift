import AppIntents
import SeferBrand
import SwiftUI
import WidgetKit

/// The widget's "Show" choice, in Edit Widget.
enum NeedsMeShow: String, AppEnum {
    case items, reasons

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Show"
    static let caseDisplayRepresentations: [NeedsMeShow: DisplayRepresentation] = [.items: "Items", .reasons: "Reasons"]
}

struct NeedsMeConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Needs Me"

    @Parameter(title: "Show", default: .items) var show: NeedsMeShow
}

struct NeedsMeEntry: TimelineEntry {
    var date: Date
    var snapshot: WidgetSnapshot?
    var style: NeedsMeStyle
}

struct NeedsMeProvider: AppIntentTimelineProvider {
    private func entry(_ configuration: NeedsMeConfiguration, snapshot: WidgetSnapshot?) -> NeedsMeEntry {
        NeedsMeEntry(date: .now, snapshot: snapshot, style: NeedsMeStyle(rawValue: configuration.show.rawValue) ?? .items)
    }

    func placeholder(in context: Context) -> NeedsMeEntry { entry(NeedsMeConfiguration(), snapshot: .sample) }

    func snapshot(for configuration: NeedsMeConfiguration, in context: Context) async -> NeedsMeEntry {
        entry(configuration, snapshot: context.isPreview ? .sample : WidgetSnapshot.read())
    }

    func timeline(for configuration: NeedsMeConfiguration, in context: Context) async -> Timeline<NeedsMeEntry> {
        Timeline(entries: [entry(configuration, snapshot: WidgetSnapshot.read())], policy: .after(.now.addingTimeInterval(15 * 60)))
    }
}

struct NeedsMeWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "PMNeedsMe", intent: NeedsMeConfiguration.self, provider: NeedsMeProvider()) { entry in
            NeedsMeEntryView(entry: entry)
                .containerBackground(Brand.card, for: .widget)
        }
        .configurationDisplayName("Needs Me")
        .description("What is waiting on you.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

private struct NeedsMeEntryView: View {
    @Environment(\.widgetFamily) private var family
    var entry: NeedsMeEntry

    var body: some View {
        NeedsMeWidgetView(snapshot: entry.snapshot, family: family, style: entry.style, now: entry.date)
    }
}

#Preview("Needs Me", as: .systemMedium) {
    NeedsMeWidget()
} timeline: {
    NeedsMeEntry(date: .now, snapshot: .sample, style: .items)
    NeedsMeEntry(date: .now, snapshot: .sample, style: .reasons)
    NeedsMeEntry(date: .now, snapshot: nil, style: .items)
}
