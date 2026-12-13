import SwiftUI

extension CalendarEvent {
    var colorValue: Color { Color(hex: color) ?? Theme.tertiary }
}

/// An event from your calendar as a line in the same list as tasks: when, which calendar, where, and a way to join the call.
/// It is not a task: tapping it does nothing, and pm never changes it.
struct EventRow: View {
    var entry: EventEntry

    var body: some View {
        // Read again each minute, so an event greys as it ends without the page being opened again.
        TimelineView(.periodic(from: .now, by: 60)) { context in
            row(ended: entry.event.hasEnded(on: entry.day, now: Day.nowLocal(now: context.date)))
        }
    }

    /// An event that has already happened today is shown quieter: greyed, and said to be over to VoiceOver.
    private func row(ended: Bool) -> some View {
        let event = entry.event
        return HStack(alignment: .top, spacing: 10) {
            Lucide("calendar-days", size: 14).foregroundStyle(event.colorValue.opacity(ended ? 0.5 : 1)).padding(.top, 2).accessibilityLabel("Event")
            VStack(alignment: .leading, spacing: 5) {
                Text(event.title).font(Theme.body).foregroundStyle(ended ? Theme.secondary : Theme.primary).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                FlowLayout(spacing: 6) {
                    Chip(event.when(on: entry.day), icon: "clock", tint: ended ? Theme.secondary : Theme.primary)
                    if let calendar = event.calendar { Text(calendar).font(Theme.small).foregroundStyle(Theme.secondary) }
                    if let location = event.location { Text(location).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
                    if event.free == true { Text("Free").font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
            if let link = event.videoUrl, let url = URL(string: link) {
                Link(destination: url) { Label("Join", icon: "link-2") }.buttonStyle(.quiet)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .accessibilityElement(children: .combine)
        .accessibilityValue(ended ? "Ended" : "")
    }
}
