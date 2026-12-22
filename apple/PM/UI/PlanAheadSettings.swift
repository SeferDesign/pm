import SwiftUI
import SeferUI

/// Settings → Planning → Plan ahead: pm makes the plan for the next working day, and for next week, on a schedule. The server does it (so it
/// happens with every device closed); this only holds the choices. See docs/planning.md.
struct PlanAheadSection: View {
    @Environment(AppSession.self) private var session
    @State private var settings: PlanAheadSettings?
    @State private var message: String?

    var body: some View {
        SettingsSection("Plan ahead") {
            if let settings {
                Toggle("Plan the next working day automatically", isOn: Binding(get: { settings.autoDay }, set: { on in edit { $0.autoDay = on } }))
                if settings.autoDay {
                    FlowLayout(spacing: 6) {
                        ForEach(ClientDraft.weekdays, id: \.day) { weekday in
                            let on = settings.autoDayDays.contains(weekday.day)
                            Button { toggle(weekday.day) } label: {
                                Text(weekday.short).font(Theme.small).frame(minWidth: 34)
                                    .padding(.horizontal, 6).padding(.vertical, 5)
                                    .foregroundStyle(on ? Color.white : Theme.secondary)
                                    .background(RoundedRectangle(cornerRadius: 6).fill(on ? Theme.accent : Theme.raised))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(weekday.name).accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                        }
                    }
                    LabeledContent("At") {
                        DatePicker("", selection: timeBinding(settings.autoDayTime) { value in edit { $0.autoDayTime = value } }, displayedComponents: .hourAndMinute)
                            .labelsHidden().notificationTimeStyle()
                    }
                    Text("On the days chosen, pm plans the next working day (Friday plans Monday).").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                Toggle("Plan next week automatically", isOn: Binding(get: { settings.autoWeek }, set: { on in edit { $0.autoWeek = on } }))
                if settings.autoWeek {
                    LabeledContent("On") {
                        RichMenuPicker(selection: Binding(get: { String(settings.autoWeekDay) }, set: { value in edit { $0.autoWeekDay = Int(value) ?? 5 } }),
                                       options: ClientDraft.weekdays.map { .init(String($0.day), $0.name, mark: .symbol("calendar")) })
                    }
                    LabeledContent("At") {
                        DatePicker("", selection: timeBinding(settings.autoWeekTime) { value in edit { $0.autoWeekTime = value } }, displayedComponents: .hourAndMinute)
                            .labelsHidden().notificationTimeStyle()
                    }
                    Text("Next week starts on the next Monday.").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                Text("The plan is a proposal to review: nothing reaches your calendar until you book it. A day you planned yourself is left alone, and a plan pm made earlier is adjusted, not replaced. To be told when a plan is ready, choose how in Notifications and keep Plans made ahead on.")
                    .font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            } else {
                Text(message ?? "Loading…").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .task { await load() }
    }

    private func toggle(_ day: Int) {
        edit { settings in
            if settings.autoDayDays.contains(day) { settings.autoDayDays.removeAll { $0 == day } } else { settings.autoDayDays.append(day) }
            settings.autoDayDays.sort()
        }
    }

    private func timeBinding(_ text: String, set: @escaping (String) -> Void) -> Binding<Date> { timeOfDayBinding(text, set: set) }

    private func load() async {
        do {
            settings = try await session.get("/planning/settings")
        } catch {
            message = error.localizedDescription
        }
    }

    /// Shows the change at once and sends it; the server's answer (or, if it refused, the old choices) replaces it.
    private func edit(_ change: (inout PlanAheadSettings) -> Void) {
        guard var changed = settings else { return }
        let before = changed
        change(&changed)
        settings = changed
        Task {
            do {
                settings = try await session.client().send("PATCH", "/planning/settings", body: changed)
            } catch {
                settings = before
                session.show(.failure, error.localizedDescription)
            }
        }
    }
}

/// A time of day kept as "HH:MM" on the server, edited as a Date (only its hour and minute count).
func timeOfDayBinding(_ text: String, set: @escaping (String) -> Void) -> Binding<Date> {
    Binding {
        let minutes = Clock.minutes(text)
        return Calendar.current.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: .now) ?? .now
    } set: { date in
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        set(Clock.text((parts.hour ?? 0) * 60 + (parts.minute ?? 0)))
    }
}

/// Settings → Planning → Lunch: how long, and when, the planner keeps time clear for lunch on a day that has none on the calendar. It shows on Today
/// (dashed) and the Plan page. The server holds it (it is the planner's), so a plan made from now on uses it; one already made keeps the lunch it was made with.
struct LunchSection: View {
    @Environment(AppSession.self) private var session
    @State private var lunch: LunchSettings?
    @State private var message: String?

    var body: some View {
        SettingsSection("Lunch") {
            if let lunch {
                LabeledContent("Length") {
                    Stepper(value: Binding(get: { lunch.lunchMinutes }, set: { value in edit { $0.lunchMinutes = value } }), in: 0...180, step: 5) {
                        Text(lunch.lunchMinutes == 0 ? "None" : Clock.duration(lunch.lunchMinutes)).monospacedDigit()
                    }
                }
                if lunch.lunchMinutes > 0 {
                    LabeledContent("Somewhere from") {
                        DatePicker("", selection: timeOfDayBinding(lunch.lunchStart) { value in edit { $0.lunchStart = value } }, displayedComponents: .hourAndMinute)
                            .labelsHidden().notificationTimeStyle()
                    }
                    LabeledContent("To") {
                        DatePicker("", selection: timeOfDayBinding(lunch.lunchEnd) { value in edit { $0.lunchEnd = value } }, displayedComponents: .hourAndMinute)
                            .labelsHidden().notificationTimeStyle()
                    }
                }
                Text("When nothing on your calendar says lunch, pm keeps this much time clear for it, as near the middle of the window as your meetings allow, and plans around it. None turns it off. A plan already made keeps the lunch it was made with.")
                    .font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            } else {
                Text(message ?? "Loading…").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            lunch = try await session.get("/planning/settings")
        } catch {
            message = error.localizedDescription
        }
    }

    /// Shows the change at once and sends it; the server's answer (or, if it refused, the old choices) replaces it.
    private func edit(_ change: (inout LunchSettings) -> Void) {
        guard var changed = lunch else { return }
        let before = changed
        change(&changed)
        lunch = changed
        Task {
            do {
                lunch = try await session.client().send("PATCH", "/planning/settings", body: changed)
            } catch {
                lunch = before
                session.show(.failure, error.localizedDescription)
            }
        }
    }
}

/// Settings → Planning → Today: **Show free time** (on by default). Today's combined view fills in the stretches of the working day with nothing
/// scheduled. Kept with the planning settings at the server, so every device and the web app agree.
struct TodayViewSection: View {
    @Environment(AppSession.self) private var session
    @State private var today: TodayViewSettings?
    @State private var message: String?

    var body: some View {
        SettingsSection("Today") {
            if let today {
                Toggle("Show free time", isOn: Binding(get: { today.showFreeTime }, set: { on in edit { $0.showFreeTime = on } }))
                Text("Today's combined view fills in the stretches of the working day with nothing scheduled (not drawn to scale), so you can see where there is room.")
                    .font(Theme.small).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            } else {
                Text(message ?? "Loading…").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            today = try await session.get("/planning/settings")
        } catch {
            message = error.localizedDescription
        }
    }

    private func edit(_ change: (inout TodayViewSettings) -> Void) {
        guard var changed = today else { return }
        let before = changed
        change(&changed)
        today = changed
        Task {
            do {
                today = try await session.client().send("PATCH", "/planning/settings", body: changed)
                session.didChangeData()
            } catch {
                today = before
                session.show(.failure, error.localizedDescription)
            }
        }
    }
}
