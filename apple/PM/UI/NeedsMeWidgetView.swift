// The Needs Me widget's drawing. It is here, not in PMWidget, so the app's tests can draw it too; the widget target compiles this file.
#if os(iOS)
import SeferBrand
import SwiftUI
import WidgetKit

/// What the Needs Me widget lists: the items themselves, or how many there are of each reason.
nonisolated enum NeedsMeStyle: String, CaseIterable, Sendable {
    case items, reasons
}

struct NeedsMeWidgetView: View {
    var snapshot: WidgetSnapshot?
    var family: WidgetFamily
    var style = NeedsMeStyle.items
    var now = Date.now

    private static let page = URL(string: "seferpm://attention")!
    private static func link(_ item: WidgetSnapshot.NeedsMeItem) -> URL {
        item.taskID.flatMap { URL(string: "seferpm://task/\($0)") } ?? page
    }

    var body: some View {
        content.widgetURL(destination)
    }

    /// A tap anywhere on a small widget goes to its one item; elsewhere to the page (rows have their own links).
    private var destination: URL {
        if family == .systemSmall, style == .items, let first = snapshot?.needsMe?.items.first { return Self.link(first) }
        return Self.page
    }

    @ViewBuilder private var content: some View {
        if let needs = snapshot?.needsMe {
            switch family {
            case .accessoryInline: inline(needs)
            case .accessoryCircular: circular(needs)
            case .accessoryRectangular: rectangular(needs)
            default:
                if needs.count == 0 { allClear } else { home(needs) }
            }
        } else {
            notLoaded
        }
    }

    // MARK: Lock Screen

    private func countText(_ count: Int) -> String { count == 1 ? "1 needs you" : "\(count) need you" }

    @ViewBuilder private func inline(_ needs: WidgetSnapshot.NeedsMe) -> some View {
        Label { Text(needs.count == 0 ? "All clear" : countText(needs.count)) } icon: { Lucide(needs.count == 0 ? "circle-check" : "bell", size: 14) }
    }

    private func circular(_ needs: WidgetSnapshot.NeedsMe) -> some View {
        ZStack {
            AccessoryWidgetBackground()
            if needs.count == 0 {
                Lucide("circle-check", size: 28).accessibilityLabel("All clear")
            } else {
                VStack(spacing: 0) {
                    Lucide("bell", size: 13)
                    Text("\(needs.count)").font(BrandFont.sized(20, .title2, weight: .semibold)).monospacedDigit()
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(countText(needs.count))
            }
        }
    }

    private func rectangular(_ needs: WidgetSnapshot.NeedsMe) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 4) {
                Lucide(needs.count == 0 ? "circle-check" : "bell", size: 13)
                Text(needs.count == 0 ? "All clear" : countText(needs.count)).font(BrandFont.heading)
            }
            if style == .reasons {
                ForEach(needs.reasons.prefix(2)) { reason in
                    Text("\(reason.count) \(WidgetSnapshot.shortName(reason))").font(BrandFont.tiny).lineLimit(1)
                }
            } else if let first = needs.items.first {
                Text(first.title).font(BrandFont.tiny).lineLimit(2).privacySensitive()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Home Screen

    private func tint(_ reason: String) -> Color {
        switch reason {
        case "agents", "responses": Brand.inProgress
        case "work_left", "pull_requests", "overdue": Brand.danger
        default: Brand.mutedForeground
        }
    }

    private func icon(_ reason: String, size: CGFloat = 12) -> some View {
        Lucide(WidgetSnapshot.icon(forReason: reason), size: size * BrandFont.scale).foregroundStyle(tint(reason))
    }

    private var title: some View {
        Text("Needs Me").font(BrandFont.heading).foregroundStyle(Brand.foreground)
    }

    private func header(_ count: Int) -> some View {
        HStack(alignment: .firstTextBaseline) {
            title
            Spacer(minLength: 4)
            Text("\(count)").font(BrandFont.title).monospacedDigit().foregroundStyle(Brand.foreground)
        }
    }

    @ViewBuilder private func home(_ needs: WidgetSnapshot.NeedsMe) -> some View {
        switch family {
        case .systemSmall: small(needs)
        case .systemMedium: medium(needs)
        default: large(needs)
        }
    }

    private func small(_ needs: WidgetSnapshot.NeedsMe) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            header(needs.count)
            Spacer(minLength: 0)
            if style == .reasons {
                ForEach(needs.reasons.prefix(4)) { reasonRow($0) }
            } else if let first = needs.items.first {
                HStack(spacing: 4) {
                    icon(first.reason)
                    Text(needs.reasons.first { $0.key == first.reason }.map(WidgetSnapshot.shortName) ?? "").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground).lineLimit(1)
                }
                Text(first.title).font(BrandFont.small.weight(.medium)).lineLimit(3).privacySensitive()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func reasonRow(_ reason: WidgetSnapshot.NeedsMeReason) -> some View {
        HStack(spacing: 5) {
            icon(reason.key)
            Text(WidgetSnapshot.shortName(reason)).font(BrandFont.tiny).lineLimit(1)
            Spacer(minLength: 2)
            Text("\(reason.count)").font(BrandFont.tiny.weight(.semibold)).monospacedDigit()
        }
        .accessibilityElement(children: .combine)
    }

    private func itemRow(_ item: WidgetSnapshot.NeedsMeItem) -> some View {
        Link(destination: Self.link(item)) {
            HStack(spacing: 6) {
                icon(item.reason)
                Text(item.title).font(BrandFont.small).lineLimit(1).layoutPriority(1).privacySensitive()
                Spacer(minLength: 4)
                if let context = item.context {
                    Text(context).font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground).lineLimit(1).privacySensitive()
                }
            }
            .foregroundStyle(Brand.foreground)
        }
    }

    private func medium(_ needs: WidgetSnapshot.NeedsMe) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            header(needs.count)
            if style == .reasons {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible())], alignment: .leading, spacing: 7) {
                    ForEach(needs.reasons.prefix(8)) { reasonRow($0) }
                }
            } else {
                ForEach(needs.items.prefix(4)) { itemRow($0) }
            }
            Spacer(minLength: 0)
        }
    }

    /// The large widget's groups: as many reasons, and as many of each one's items, as the height holds (a heading counts as a row).
    static func groups(_ needs: WidgetSnapshot.NeedsMe, rows: Int, each: Int) -> [(reason: WidgetSnapshot.NeedsMeReason, items: [WidgetSnapshot.NeedsMeItem])] {
        var left = rows
        var groups: [(reason: WidgetSnapshot.NeedsMeReason, items: [WidgetSnapshot.NeedsMeItem])] = []
        for reason in needs.reasons where left >= 2 {
            let items = Array(needs.items.filter { $0.reason == reason.key }.prefix(min(each, left - 1)))
            guard !items.isEmpty else { continue }
            groups.append((reason, items))
            left -= items.count + 1
        }
        return groups
    }

    private func large(_ needs: WidgetSnapshot.NeedsMe) -> some View {
        // By reason, every reason with its first item; otherwise up to three items of each.
        let groups = Self.groups(needs, rows: 12, each: style == .reasons ? 1 : 3)
        let rest = needs.count - groups.reduce(0) { $0 + $1.items.count }
        return VStack(alignment: .leading, spacing: 6) {
            header(needs.count)
            ForEach(groups, id: \.reason.key) { group in
                HStack(spacing: 4) {
                    Text(group.reason.title).font(BrandFont.tiny.weight(.medium)).foregroundStyle(Brand.mutedForeground)
                    if style == .reasons {
                        Spacer(minLength: 4)
                        Text("\(group.reason.count)").font(BrandFont.tiny.weight(.semibold)).monospacedDigit()
                    }
                }
                .padding(.top, 2)
                ForEach(group.items) { itemRow($0) }
            }
            Spacer(minLength: 0)
            if rest > 0 && style == .items {
                Text("+\(rest) more").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground)
            }
        }
    }

    // MARK: Nothing to show

    /// Nothing is waiting: say so, and what comes next if today's plan or list has something.
    private var allClear: some View {
        let next = snapshot?.upcomingPlan(now: WidgetSnapshot.localText(now)).first
        let nextText = next.map { "\(WidgetSnapshot.clock($0.start)) \($0.title)" } ?? snapshot?.items.first?.title
        return VStack(spacing: 6) {
            Spacer(minLength: 0)
            Lucide("circle-check", size: (family == .systemLarge ? 52 : 34) * BrandFont.scale).foregroundStyle(Brand.success)
            Text("All clear").font(family == .systemLarge ? BrandFont.title : BrandFont.heading)
            Text("Nothing needs you").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground)
            Spacer(minLength: 0)
            if let nextText {
                Link(destination: URL(string: "seferpm://today")!) {
                    HStack(spacing: 4) {
                        Lucide(next == nil ? "circle" : "calendar", size: 11 * BrandFont.scale)
                        Text(nextText).font(BrandFont.tiny).lineLimit(1).privacySensitive()
                    }
                    .foregroundStyle(Brand.mutedForeground)
                }
                .accessibilityLabel("Next: \(nextText)")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder private var notLoaded: some View {
        switch family {
        case .accessoryInline: Text("Open pm")
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                Lucide("bell", size: 24).accessibilityLabel("Open pm")
            }
        default:
            VStack(spacing: 6) {
                if family != .accessoryRectangular { Lucide("bell", size: 28 * BrandFont.scale).foregroundStyle(Brand.mutedForeground) }
                Text("Open pm").font(BrandFont.heading)
                if family != .accessoryRectangular { Text("to load Needs Me").font(BrandFont.tiny).foregroundStyle(Brand.mutedForeground) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}
#endif
