import SwiftUI

extension CalendarEvent {
    var colorValue: Color { Color(hex: color) ?? Theme.tertiary }
}

/// An event from your calendar as a line in the same list as tasks: when, which calendar, where, and a way to join the call.
/// It is not a task: tapping it does nothing, and pm never changes it.
struct EventRow: View {
    var entry: EventEntry

    var body: some View {
        let event = entry.event
        HStack(alignment: .top, spacing: 10) {
            Lucide("calendar-days", size: 14).foregroundStyle(event.colorValue).padding(.top, 2).accessibilityLabel("Event")
            VStack(alignment: .leading, spacing: 5) {
                Text(event.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                FlowLayout(spacing: 6) {
                    Chip(event.when(on: entry.day), icon: "clock", tint: Theme.primary)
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
    }
}
