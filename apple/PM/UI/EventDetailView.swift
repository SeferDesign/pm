import SwiftUI

/// What a calendar event holds, opened from its row: beside the page (the same inspector a task opens in) on the Mac and iPad, a sheet on
/// the iPhone. pm only reads events from your calendar, so this shows them and changes nothing.
struct EventDetailView: View {
    var entry: EventEntry
    @Environment(AppRouter.self) private var router
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    private var event: CalendarEvent { entry.event }

    var body: some View {
        VStack(spacing: 0) {
            // On the Mac the Close button is in the window's toolbar; on the iPhone the sheet has its own.
            #if !os(macOS)
            if sizeClass == .regular { closeBar }
            #endif
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    header
                    VStack(alignment: .leading, spacing: 10) {
                        detail("calendar-days", "Date") { Text(dates) }
                        detail("clock", "Time") {
                            HStack(spacing: 8) {
                                Text(event.when(on: entry.day))
                                if event.free == true { Chip("Free") }
                            }
                        }
                        if let place = event.place { detail("map-pin", "Location") { Text(place).textSelection(.enabled) } }
                        if let guests = event.attendees, !guests.isEmpty {
                            detail("users", "Guests") {
                                VStack(alignment: .leading, spacing: 2) {
                                    ForEach(guests) { guest in
                                        if let name = guest.name, !name.isEmpty {
                                            (Text(name) + Text("  \(guest.email)").foregroundStyle(Theme.secondary)).textSelection(.enabled)
                                        } else {
                                            Text(guest.email).textSelection(.enabled)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if let link = event.videoUrl, let url = URL(string: link) {
                        Link(destination: url) { Label("Join", icon: "video").labelStyle(.titleAndIcon) }.buttonStyle(.prominent)
                    }
                    if let text = event.description, !text.isEmpty {
                        Divider().overlay(Theme.divider)
                        MarkdownView(source: text.replacingOccurrences(of: "\n", with: "  \n"), taskChips: false)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
        #if os(macOS)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { router.selectedEvent = nil } label: { Label("Close", icon: "x").labelStyle(.titleAndIcon) }
                    .keyboardShortcut(.cancelAction).help("Close the event (Esc)")
            }
        }
        #endif
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(event.title).font(Theme.title).foregroundStyle(Theme.primary).textSelection(.enabled)
            if let calendar = event.calendar {
                HStack(spacing: 6) {
                    Circle().stroke(event.colorValue, lineWidth: 1.5).frame(width: 8, height: 8)
                    Text(calendar).font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
        }
    }

    /// "Mon, Dec 14", or "Mon, Dec 14 – Wed, Dec 16" for an all-day event that runs on.
    private var dates: String {
        let first = Clock.day(event.startLocal), last = Clock.day(event.endLocal)
        return event.allDay && last > first ? "\(Day.label(first)) – \(Day.label(last))" : Day.label(entry.day)
    }

    private func detail<Content: View>(_ icon: String, _ name: String, @ViewBuilder _ content: () -> Content) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Lucide(icon, size: 14).foregroundStyle(Theme.secondary).frame(width: 14).accessibilityLabel(name)
            content().font(Theme.body).foregroundStyle(Theme.primary).frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    #if !os(macOS)
    /// A close button at the top of the pane, where it can be found; Escape does the same.
    private var closeBar: some View {
        HStack {
            Text("Event").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
            Spacer()
            Button { router.selectedEvent = nil } label: { Label("Close", icon: "x").labelStyle(.titleAndIcon) }
                .buttonStyle(.quiet).keyboardShortcut(.cancelAction).help("Close the event (Esc)")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .overlay(alignment: .bottom) { Divider().overlay(Theme.divider) }
    }
    #endif
}
