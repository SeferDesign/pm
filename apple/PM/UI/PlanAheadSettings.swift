import SwiftUI
import SeferUI
import SeferBrand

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
                    .help("Nothing is booked until you approve. Days you planned are left alone.")
                if settings.autoDay {
                    FlowLayout(spacing: 6) {
                        ForEach(ClientDraft.weekdays, id: \.day) { weekday in
                            let on = settings.autoDayDays.contains(weekday.day)
                            Button { toggle(weekday.day) } label: {
                                Text(weekday.short).font(Theme.small).frame(minWidth: 34)
                                    .padding(.horizontal, 6).padding(.vertical, 5)
                                    .foregroundStyle(on ? Color.white : Theme.secondary)
                                    .background(RoundedRectangle(cornerRadius: Theme.radiusSmall).fill(on ? Theme.accent : Theme.raised))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(weekday.name).accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                        }
                    }
                    LabeledContent("At") {
                        DatePicker("", selection: timeBinding(settings.autoDayTime) { value in edit { $0.autoDayTime = value } }, displayedComponents: .hourAndMinute)
                            .labelsHidden().notificationTimeStyle()
                    }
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
                }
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
                    let lengths = [0, 30, 45, 60]
                    RichMenuPicker(selection: Binding(get: { lunch.lunchMinutes }, set: { value in edit { $0.lunchMinutes = value } }),
                                   options: (lengths + (lengths.contains(lunch.lunchMinutes) ? [] : [lunch.lunchMinutes])).sorted()
                                       .map { .init($0, $0 == 0 ? "None" : Clock.duration($0), mark: .symbol("utensils")) })
                }
                .help("Used when your calendar has no “lunch”")
                if lunch.lunchMinutes > 0 {
                    LabeledContent("Somewhere from") {
                        HStack(spacing: 6) {
                            DatePicker("From", selection: timeOfDayBinding(lunch.lunchStart) { value in edit { $0.lunchStart = value } }, displayedComponents: .hourAndMinute)
                                .labelsHidden().notificationTimeStyle()
                            Text("to").font(Theme.small).foregroundStyle(Theme.secondary)
                            DatePicker("To", selection: timeOfDayBinding(lunch.lunchEnd) { value in edit { $0.lunchEnd = value } }, displayedComponents: .hourAndMinute)
                                .labelsHidden().notificationTimeStyle()
                        }
                    }
                }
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
                    .help("In Today’s combined view")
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

/// Settings → Planning → Working hours: the days and hours plans are made in, and the breaks they keep clear.
struct WorkHoursSection: View {
    @Environment(AppSession.self) private var session
    @State private var hours: WorkHours?
    @State private var message: String?

    var body: some View {
        SettingsSection("Working hours") {
            if let hours {
                FlowLayout(spacing: 6) {
                    ForEach(ClientDraft.weekdays, id: \.day) { weekday in
                        let on = hours.workdays.contains(weekday.day)
                        Button {
                            // At least one working day.
                            if !on { edit { $0.workdays = ($0.workdays + [weekday.day]).sorted() } } else if hours.workdays.count > 1 { edit { $0.workdays.removeAll { $0 == weekday.day } } }
                        } label: { Chip(weekday.short, tint: on ? Theme.accent : Theme.secondary) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(weekday.name).accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    }
                }
                span("Hours", hours.workStart, hours.workEnd) { start, end in edit { $0.workStart = start; $0.workEnd = end } }
                ForEach(Array(hours.breaks.enumerated()), id: \.offset) { index, pause in
                    HStack {
                        span(pause.label, pause.start, pause.end) { start, end in edit { $0.breaks[index].start = start; $0.breaks[index].end = end } }
                        Button { edit { $0.breaks.remove(at: index) } } label: { Lucide("x", size: 14) }.buttonStyle(.plain).accessibilityLabel("Remove \(pause.label)")
                    }
                }
                Button("Add break", icon: "plus") { edit { $0.breaks.append(.init(label: "Break", start: "15:00", end: "15:15")) } }
            } else {
                Text(message ?? "Loading…").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .task { await load() }
    }

    /// From and to on one row.
    private func span(_ label: String, _ start: String, _ end: String, set: @escaping (String, String) -> Void) -> some View {
        LabeledContent(label) {
            HStack(spacing: 6) {
                DatePicker("From", selection: timeOfDayBinding(start) { set($0, end) }, displayedComponents: .hourAndMinute).labelsHidden().notificationTimeStyle()
                Text("to").font(Theme.small).foregroundStyle(Theme.secondary)
                DatePicker("To", selection: timeOfDayBinding(end) { set(start, $0) }, displayedComponents: .hourAndMinute).labelsHidden().notificationTimeStyle()
            }
        }
    }

    private func load() async {
        do { hours = try await session.get("/planning/settings") } catch { message = error.localizedDescription }
    }

    private func edit(_ change: (inout WorkHours) -> Void) {
        guard var changed = hours else { return }
        let before = changed
        change(&changed)
        hours = changed
        Task {
            do {
                hours = try await session.client().send("PATCH", "/planning/settings", body: changed)
                session.didChangeData()
            } catch {
                hours = before
                session.show(.failure, error.localizedDescription)
            }
        }
    }
}

/// Settings → Planning → Blocks: how long what the planner makes is.
struct BlockSizesSection: View {
    @Environment(AppSession.self) private var session
    @State private var sizes: BlockSizes?
    @State private var message: String?

    private static let fields: [(title: String, path: WritableKeyPath<BlockSizes, Int>, choices: [Int])] = [
        ("Gap between blocks", \.bufferMinutes, [0, 5, 10, 15, 30]),
        ("Task with no estimate", \.defaultTaskMinutes, [15, 30, 45, 60, 90, 120]),
        ("Shortest task", \.taskMinutesMin, [15, 30, 45, 60]),
        ("Longest task", \.taskMinutesMax, [60, 90, 120, 180, 240]),
        ("Shortest block", \.minBlockMinutes, [15, 20, 25, 30, 45]),
        ("Longest block", \.maxBlockMinutes, [60, 90, 120, 180, 240]),
        ("Most in a day", \.maxFocusMinutes, [240, 300, 360, 420, 480])
    ]

    var body: some View {
        SettingsSection("Blocks") {
            if let sizes {
                ForEach(Self.fields, id: \.title) { field in
                    let value = sizes[keyPath: field.path]
                    LabeledContent(field.title) {
                        RichMenuPicker(selection: Binding(get: { value }, set: { chosen in edit { $0[keyPath: field.path] = chosen } }),
                                       options: (field.choices + (field.choices.contains(value) ? [] : [value])).sorted().map { .init($0, $0 == 0 ? "None" : Clock.duration($0), mark: .symbol("clock")) })
                    }
                }
            } else {
                Text(message ?? "Loading…").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .task { await load() }
    }

    private func load() async {
        do { sizes = try await session.get("/planning/settings") } catch { message = error.localizedDescription }
    }

    private func edit(_ change: (inout BlockSizes) -> Void) {
        guard var changed = sizes else { return }
        let before = changed
        change(&changed)
        sizes = changed
        Task {
            do {
                sizes = try await session.client().send("PATCH", "/planning/settings", body: changed)
                session.didChangeData()
            } catch {
                sizes = before
                session.show(.failure, error.localizedDescription)
            }
        }
    }
}
