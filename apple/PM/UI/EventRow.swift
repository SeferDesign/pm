import SwiftUI
import SeferUI
import SeferBrand

extension CalendarEvent {
    var colorValue: Color { Color(hex: color) ?? Theme.tertiary }
}

/// An event from your calendar as a line in the same list as tasks. It is not a task: tapping it opens what it holds (`EventDetailView`), and pm never changes it.
/// Its calendar's color is on its icon and on the calendar's chip, and its parts sit in the task rows' columns: the calendar icon where a
/// task has its status circle, the title where a task has its title, the calendar, time and Join button where a task has its chips.
struct EventRow: View {
    var entry: EventEntry
    @Environment(AppRouter.self) private var router
    @Environment(AppSession.self) private var session
    /// How wide the row is, which decides its layout, as in `TaskRow`.
    @State private var width: CGFloat?
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    private var isNarrow: Bool {
        if let width { return width < TaskRow.narrow }
        #if !os(macOS)
        return sizeClass == .compact
        #else
        return false
        #endif
    }

    var body: some View {
        // Read again each minute, so an event greys as it ends without the page being opened again.
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let ended = entry.event.hasEnded(on: entry.day, now: Day.nowLocal(now: context.date))
            Group { if isNarrow { phoneBody(ended: ended) } else { wideBody(ended: ended) } }
                .accessibilityElement(children: .combine)
                .accessibilityValue(ended ? "Ended" : "")
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { router.selectedEvent = entry }
        }
        .contentShape(Rectangle())
        .onTapGesture { router.selectedEvent = entry }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    private func icon(ended: Bool) -> some View {
        Lucide("calendar-days", size: 16).foregroundStyle(entry.event.colorValue.opacity(ended ? 0.5 : 1)).frame(width: 16, height: 16).accessibilityLabel("Event")
    }

    private func title(ended: Bool) -> some View {
        Text(entry.event.title).font(Theme.rowTitle).foregroundStyle(ended ? Theme.secondary : Theme.primary)
    }

    private func timeChip(ended: Bool) -> some View {
        Chip(entry.event.when(on: entry.day), icon: "clock", tint: ended ? Theme.secondary : Theme.primary)
    }

    /// Which calendar, with its color.
    @ViewBuilder private var calendarChip: some View {
        if let calendar = entry.event.calendar {
            HStack(spacing: 5) {
                Circle().fill(entry.event.colorValue).frame(width: 7, height: 7).accessibilityHidden(true)
                Text(calendar).lineLimit(1)
            }
            .font(Theme.small).foregroundStyle(Theme.secondary)
            .padding(.horizontal, 8).frame(height: 22)
            .overlay(Capsule().strokeBorder(Theme.divider))
        }
    }

    private var hasDetails: Bool { entry.event.locationText != nil || entry.event.free == true }

    /// Where, and whether it leaves you free.
    @ViewBuilder private var details: some View {
        let event = entry.event
        if let place = event.locationText { Text(place).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
        if event.free == true { Text("Free").font(Theme.small).foregroundStyle(Theme.secondary) }
    }

    @ViewBuilder private var join: some View {
        if let link = entry.event.videoUrl, let url = URL(string: link) {
            Link(destination: url) { Label("Join", icon: "link-2") }.buttonStyle(.quiet)
        }
    }

    /// In a narrow column an event is as a task is: the title (which may wrap), then the time and details.
    private func phoneBody(ended: Bool) -> some View {
        HStack(alignment: .top, spacing: 10) {
            icon(ended: ended).padding(.top, 2)
            VStack(alignment: .leading, spacing: 5) {
                title(ended: ended).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                FlowLayout(spacing: 6) {
                    calendarChip
                    timeChip(ended: ended)
                    details
                }
            }
            join
        }
        .padding(.horizontal, Theme.rowInset).padding(.vertical, 10)
        .frame(minHeight: height, alignment: .leading)
    }

    /// Wide, the columns are a task row's: its priority and source icons (an empty space here), then the icon where the status circle is,
    /// then the title, with the details under it, and the time and Join where a task's chips are.
    private func wideBody(ended: Bool) -> some View {
        HStack(spacing: 10) {
            if session.taskPreview.shows(.source) { Color.clear.frame(width: TaskRow.leadingColumns(source: true), height: 1) }
            icon(ended: ended)
            VStack(alignment: .leading, spacing: 3) {
                title(ended: ended).lineLimit(1)
                if hasDetails { HStack(spacing: 8) { details }.lineLimit(1) }
            }
            Spacer(minLength: 8)
            calendarChip
            timeChip(ended: ended)
            join
        }
        .padding(.horizontal, Theme.rowInset)
        .frame(height: height)
    }

    /// As tall as a task row, unless a second line needs more.
    private var height: CGFloat { hasDetails ? 54 : 46 }
}

/// An event in the calm Upcoming's column: an outlined line with its title and time.
struct DayEventCard: View {
    var entry: EventEntry
    /// Under "Next week" or "Later" the day is not said by where it is.
    var showDay = false
    @Environment(AppRouter.self) private var router

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let event = entry.event
            let ended = event.hasEnded(on: entry.day, now: Day.nowLocal(now: context.date))
            let oneDay = Clock.day(event.startLocal) == entry.day && Clock.day(event.endLocal) == entry.day
            let time = event.allDay || !oneDay ? event.when(on: entry.day) : DayTimeline.times(event.startLocal, event.endLocal)
            HStack(spacing: 8) {
                Button { router.selectedEvent = entry } label: {
                    HStack(spacing: 8) {
                        Text(event.title).font(BrandFont.sized(13)).foregroundStyle(ended ? Theme.secondary : Theme.primary).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(showDay ? "\(Day.short(entry.day))  \(time)" : time).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary).lineLimit(1).fixedSize()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(ended ? "Ended" : "")
                if !ended, let link = event.videoUrl, let url = URL(string: link) {
                    Link("Join", destination: url).font(BrandFont.sized(12, weight: .medium)).foregroundStyle(Theme.accent)
                }
            }
            .padding(.horizontal, 13).frame(minHeight: 34)
            .overlay(RoundedRectangle(cornerRadius: BrandLayout.radiusMedium).strokeBorder(Theme.divider))
        }
    }
}

/// A project due that day, in the same column.
struct DayTargetCard: View {
    var project: Project
    @Environment(AppRouter.self) private var router

    var body: some View {
        Button { router.open(.project("\(project.clientSlug ?? "")/\(project.slug)")) } label: {
            HStack(spacing: 8) {
                Lucide("flag", size: 12).foregroundStyle(Theme.secondary).accessibilityHidden(true)
                Text(project.name).font(BrandFont.sized(13)).foregroundStyle(Theme.primary).lineLimit(1)
                Spacer(minLength: 8)
                Text("Target").font(BrandFont.sized(12)).foregroundStyle((project.targetDate ?? "") < Day.today() ? Theme.danger : Theme.secondary)
            }
            .padding(.horizontal, 13).frame(minHeight: 34)
            .overlay(RoundedRectangle(cornerRadius: BrandLayout.radiusMedium).strokeBorder(Theme.divider))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
