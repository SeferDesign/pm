import SwiftUI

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
                Text("The plan is a proposal to review: nothing reaches your calendar until you book it. A day or week that already has a plan is adjusted, not replaced, and what changed is noted on it. To be told when a plan is ready, choose how in Notifications and keep Plans made ahead on.")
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

    /// A time of day kept as "HH:MM" on the server, edited as a Date (only its hour and minute count).
    private func timeBinding(_ text: String, set: @escaping (String) -> Void) -> Binding<Date> {
        Binding {
            let minutes = Clock.minutes(text)
            return Calendar.current.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: .now) ?? .now
        } set: { date in
            let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
            set(Clock.text((parts.hour ?? 0) * 60 + (parts.minute ?? 0)))
        }
    }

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
