import SwiftUI
import SeferUI
import SeferBrand

/// Birthdays (`CalendarEvent.isBirthday`) as a small quiet strip above a list, not rows in it: a cake and the name. Pointing at one on the
/// Mac shows **Message**, which opens Messages with "Happy birthday, Jane!" filled in (on the iPhone and iPad it is always there; the
/// context menu and VoiceOver have it too). With `showDay`, each says which day it is on (a list of several days).
struct BirthdayStrip: View {
    var entries: [EventEntry]
    var showDay = false

    var body: some View {
        GroupStrip(entries) { BirthdayChip(entry: $0, showDay: showDay) }
    }
}

private struct BirthdayChip: View {
    var entry: EventEntry
    var showDay: Bool
    @Environment(\.openURL) private var openURL
    @Environment(AppSession.self) private var session

    private var event: CalendarEvent { entry.event }

    var body: some View {
        Chip(event.title, icon: "cake", iconTint: event.colorValue, detail: showDay ? Day.short(entry.day) : nil,
             action: Chip.Action(icon: "message-square", label: "Message about \(event.title)", title: "Message", onHover: true) { message() })
            .contextMenu {
                Button("Message", icon: "message-square") { message() }.menuIcons()
            }
    }

    /// Looks up their number in your Google contacts, then opens Messages to them; without one, Messages opens with no one chosen.
    private func message() {
        Task {
            var phone: String?
            do {
                var query = ["account": event.account ?? "", "name": event.birthdayName]
                if let contact = event.birthdayContact { query["contact"] = contact }
                let found: BirthdayContact = try await session.get("/calendar/birthday-contact", query: query)
                phone = found.phone
                if found.reconnect == true { session.show(.failure, "Reconnect Google in Accounts to message them") }
                else if let problem = found.problem { session.show(.failure, "Could not read your contacts: \(problem)") }
            } catch {}
            if let url = event.birthdayMessageURL(phone: phone) { openURL(url) }
        }
    }
}
