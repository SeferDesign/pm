import SwiftUI

/// Birthdays (`CalendarEvent.isBirthday`) as a small quiet strip above a list, not rows in it: a cake and the name. Pointing at one on the
/// Mac shows **Message**, which opens Messages with "Happy birthday, Jane!" filled in (on the iPhone and iPad it is always there; the
/// context menu and VoiceOver have it too). With `showDay`, each says which day it is on (a list of several days).
struct BirthdayStrip: View {
    var entries: [EventEntry]
    var showDay = false

    var body: some View {
        if !entries.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(entries) { BirthdayChip(entry: $0, showDay: showDay) }
            }
            .padding(.horizontal, 20).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct BirthdayChip: View {
    var entry: EventEntry
    var showDay: Bool
    @Environment(\.openURL) private var openURL
    @State private var hovering = false

    private var event: CalendarEvent { entry.event }

    private var showsMessage: Bool {
        #if os(macOS)
        hovering
        #else
        true
        #endif
    }

    var body: some View {
        HStack(spacing: 5) {
            Lucide("cake", size: 13).foregroundStyle(event.colorValue)
            Text(event.title).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1)
            if showDay { Text(Day.short(entry.day)).font(Theme.small).foregroundStyle(Theme.tertiary) }
            if showsMessage {
                Button(action: message) {
                    HStack(spacing: 3) {
                        Lucide("message-square", size: 11)
                        Text("Message").font(Theme.small)
                    }
                    .foregroundStyle(Theme.primary)
                    .padding(.horizontal, 6).frame(minHeight: 18)
                    .background(Theme.hover, in: Capsule())
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Message about \(event.title)")
            }
        }
        .padding(.leading, 8).padding(.trailing, showsMessage ? 4 : 8).frame(minHeight: 24)
        .overlay(Capsule().strokeBorder(Theme.divider, lineWidth: 1))
        .contentShape(Capsule())
        .onHover { hovering = $0 }
        .contextMenu {
            Button("Message", icon: "message-square", action: message).menuIcons()
        }
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Message", message)
    }

    private func message() {
        if let url = event.birthdayMessageURL { openURL(url) }
    }
}
