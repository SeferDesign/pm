import SwiftUI

/// Every client's retainer at once (under Library, after Clients): hours used this period, pace and where the period ends at that pace, the
/// clients behind pace first. The server orders the lines and warns about an overrun or under-use; the same is told as a notification.
struct RetainersScreen: View {
    var body: some View {
        VStack(spacing: 0) {
            PageTitle("Retainers", subtitle: "Each client's hours used this period against what it pays for, the ones behind pace first")
            Divider().overlay(Theme.divider)
            Loaded(load: { session in try await session.loadRetainers() }) { items, _ in
                ScrollView { RetainersContent(items: items) }
            }
        }
    }
}

/// The page's body (drawn on its own by the snapshot test, which does not draw scroll views).
struct RetainersContent: View {
    var items: [RetainerItem]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if items.isEmpty {
                Text("No client has a retainer yet. Set one in a client's Edit sheet (Clients), and tie the client to a Biz client to read its time.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                Text(RetainerOverview.summary(items)).font(Theme.small).foregroundStyle(Theme.secondary)
                // One column on a phone, two where there is room.
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 380), spacing: 12, alignment: .top)], alignment: .leading, spacing: 12) {
                    ForEach(items) { RetainerCard(item: $0) }
                }
            }
        }
        .padding(20).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// How a retainer's pace reads in a chip: over the retainer, ahead of pace, on track or behind.
struct RetainerPaceChip: View {
    var retainer: Retainer

    var body: some View {
        Chip(retainer.paceLabel, icon: retainer.over == true ? "triangle-alert" : retainer.pace == "ahead" ? "gauge" : "circle-check",
             tint: retainer.over == true ? Theme.danger : retainer.pace == "ahead" ? Theme.inProgress : Theme.secondary)
    }
}

/// One client's retainer: its name (to its page), the hours used, a warning when it is worth one, the pace and where the period ends at it.
private struct RetainerCard: View {
    var item: RetainerItem

    private var retainer: Retainer { item.retainer }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                NavigationLink(value: AppRouter.Destination.client(item.client)) {
                    HStack(spacing: 6) {
                        Circle().fill(Color(hex: item.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8)
                        Text(item.clientName).font(Theme.heading).foregroundStyle(Theme.primary)
                    }
                }
                .buttonStyle(.plain)
                Text("\(retainer.hours.map { String(format: "%g", $0) } ?? "")h a \(retainer.periodName)").font(Theme.small).foregroundStyle(Theme.secondary)
                Spacer(minLength: 0)
            }
            if retainer.available, let used = retainer.usedMinutes, let total = retainer.retainerMinutes {
                HStack(spacing: 6) {
                    if let label = item.warningLabel {
                        Chip(label, icon: "triangle-alert", tint: item.warning == "overrun" ? Theme.danger : Theme.inProgress)
                    }
                    RetainerPaceChip(retainer: retainer)
                }
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(Retainer.duration(used)).font(.system(size: 22, weight: .semibold)).monospacedDigit()
                    Text("of \(Retainer.duration(total)) this \(retainer.periodName) (\(retainer.percent ?? 0)%)").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                PaceBar(fill: Double(used) / Double(max(total, 1)), elapsedPercent: retainer.elapsedPercent ?? 0, tint: retainer.over == true ? Theme.danger : Theme.accent)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(retainer.percent ?? 0) percent of the retainer used, \(retainer.elapsedPercent ?? 0) percent of the \(retainer.periodName) gone")
                Text("\(item.outlook ?? "") by \(retainer.periodEnd.map(Day.short) ?? "the end of the period"); about \(Retainer.duration(retainer.expectedMinutes ?? 0)) is where it should be, with \(retainer.elapsedPercent ?? 0)% of the \(retainer.periodName) gone.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                Text("\(retainer.reason ?? "Biz could not say").").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.divider))
    }
}
