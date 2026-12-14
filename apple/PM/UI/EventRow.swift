import SwiftUI

extension CalendarEvent {
    var colorValue: Color { Color(hex: color) ?? Theme.tertiary }
}

/// An event from your calendar as a line in the same list as tasks. It is not a task: tapping it does nothing, and pm never changes it.
/// It is taller than a task (two lines: the title, then the calendar and place) and marked as an event by its calendar's color (a short
/// edge and a faint wash), but its parts sit in the task rows' columns: the calendar icon where a task has its status circle, the title
/// where a task has its title, the time and the Join button where a task has its chips.
struct EventRow: View {
    var entry: EventEntry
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
                .modifier(EventMark(color: entry.event.colorValue, ended: ended))
                .accessibilityElement(children: .combine)
                .accessibilityValue(ended ? "Ended" : "")
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    private func icon(ended: Bool) -> some View {
        Lucide("calendar-days", size: 14).foregroundStyle(entry.event.colorValue.opacity(ended ? 0.5 : 1)).frame(width: 14, height: 14).accessibilityLabel("Event")
    }

    private func title(ended: Bool) -> some View {
        Text(entry.event.title).font(Theme.body).foregroundStyle(ended ? Theme.secondary : Theme.primary)
    }

    private func timeChip(ended: Bool) -> some View {
        Chip(entry.event.when(on: entry.day), icon: "clock", tint: ended ? Theme.secondary : Theme.primary)
    }

    /// Which calendar, where, and whether it leaves you free.
    @ViewBuilder private var details: some View {
        let event = entry.event
        if let calendar = event.calendar { Text(calendar).font(Theme.small).foregroundStyle(Theme.secondary) }
        if let place = event.place { Text(place).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
        if let service = event.joinService { CallService(name: service) }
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
                    timeChip(ended: ended)
                    details
                }
            }
            join
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(minHeight: Self.height, alignment: .leading)
    }

    /// Wide, the columns are a task row's: its priority and source icons (an empty space here), then the icon where the status circle is,
    /// then the title, with the details under it, and the time and Join where a task's chips are.
    private func wideBody(ended: Bool) -> some View {
        HStack(spacing: 10) {
            Color.clear.frame(width: TaskRow.leadingColumns, height: 1)
            icon(ended: ended)
            VStack(alignment: .leading, spacing: 3) {
                title(ended: ended).lineLimit(1)
                HStack(spacing: 8) { details }.lineLimit(1)
            }
            Spacer(minLength: 8)
            timeChip(ended: ended)
            join
        }
        .padding(.horizontal, 14)
        .frame(height: Self.height)
    }

    /// A task row is 38 pt; an event's two lines make it taller.
    private static let height: CGFloat = 54
}

/// A faint wash of the calendar's color and a short rounded edge in it, so an event reads as one at a glance; quieter once it has ended.
private struct EventMark: ViewModifier {
    var color: Color
    var ended: Bool

    func body(content: Content) -> some View {
        content
            .background(color.opacity(ended ? 0.03 : 0.07))
            .overlay(alignment: .leading) {
                Capsule().fill(color.opacity(ended ? 0.25 : 0.5)).frame(width: 3).padding(.vertical, 8).padding(.leading, 3)
            }
    }
}

/// Where a call is, "on Zoom", with the service's mark beside its name in the text's color (a plain video icon for a service without one).
struct CallService: View {
    var name: String

    /// The services with a mark of their own (Simple Icons, CC0), by the name `CalendarEvent.service(of:)` gives.
    private static let marks = ["Google Meet": "CallGoogleMeet", "Zoom": "CallZoom", "Webex": "CallWebex", "GoTo Meeting": "CallGoToMeeting",
                                "Jitsi": "CallJitsi", "ClickUp": "CallClickUp", "Notion": "CallNotion"]

    var body: some View {
        HStack(spacing: 4) {
            Text("on")
            if let asset = Self.marks[name] {
                // Zoom's mark is its wordmark, so it is wider than the others.
                Image(asset).resizable().scaledToFit().frame(width: name == "Zoom" ? 22 : 11, height: 11)
            } else {
                Lucide("video", size: 11)
            }
            Text(name)
        }
        .font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1)
        .accessibilityElement(children: .ignore).accessibilityLabel("on \(name)")
    }
}
