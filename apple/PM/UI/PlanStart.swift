import SDCPower
import SwiftUI
import SeferUI
import SeferBrand

/// The first plan for a day or week: what to keep in mind and how to plan, then make it. The same grouped form as Meeting and the others.
struct PlanStart: View {
    @Environment(AppSession.self) private var session
    var kind: String
    var date: String
    /// The day or week is before today: it can be looked at but not planned.
    var past = false
    var created: (Plan) -> Void
    @State private var instruction = ""
    @State private var busy: String?
    @State private var by = "project"
    @State private var recent: [String] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            FieldRow("Notes") {
                TextField("Notes for the plan", text: $instruction, prompt: Text("Optional"), axis: .vertical).labelsHidden().lineLimit(1...4).textFieldStyle(.plain)
                    .onKeyPress(.return, phases: .down) { press in
                        guard press.modifiers.contains(.command), busy == nil, !past else { return .ignored }
                        Task { await make(claude: true) }
                        return .handled
                    }
                if !recent.isEmpty {
                    Menu {
                        ForEach(recent, id: \.self) { note in Button(note, icon: "history") { instruction = note } }
                            .menuIcons()
                    } label: { Lucide("history") }
                    .menuStyle(.button).buttonStyle(.quiet).menuIndicator(.hidden).fixedSize()
                    .help("Recent notes").accessibilityLabel("Recent notes")
                }
            }
            .background {
                Button("") { Task { await make(claude: true) } }.keyboardShortcut(.return, modifiers: .command)
                    .disabled(busy != nil || past).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
            }
            FieldRow("Plan by") {
                RichMenuPicker(selection: $by, options: [
                    .init("project", "Project", mark: .symbol("folder-kanban")),
                    .init("task", "Task", mark: .symbol("list-todo"))
                ])
            }
            if past {
                Text("Plans cannot be made for \(kind == "week" ? "a week" : "a day") before today.").font(Theme.small).foregroundStyle(Theme.danger).padding(.top, 12)
            }
            AgentSplitButton(title: busy == nil ? "Plan my \(kind)" : "Planning…", icon: "calendar-clock", help: "Nothing is booked until you approve", prominent: true,
                             groups: [[.init(id: "rules", title: "Plan without AI", icon: "list-checks") { Task { await make(claude: false) } }]],
                             menuLabel: "More ways to plan") { Task { await make(claude: true) } }
                .disabled(busy != nil || past)
                .padding(.top, 16)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: BrandLayout.formWidth, alignment: .leading)
        .padding(.horizontal, 24).padding(.vertical, 12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .task {
            if let settings: PlanningSettings = try? await session.get("/planning/settings"), let planBy = settings.planBy { by = planBy }
            recent = (try? await session.get("/plans/notes") as PlanNotes)?.notes ?? []
        }
    }

    private func make(claude: Bool) async {
        busy = claude ? "claude" : "rules"
        defer { busy = nil }
        do {
            let text = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
            let plan: Plan = try await session.client().send("POST", "/plans", body: PlanCreate(kind: kind, date: date, instruction: text.isEmpty ? nil : text, claude: claude, by: by, engine: claude ? DevicePlanner.engine : nil))
            DevicePlanner.start(plan, session: session)
            created(plan)
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}

/// Over the calendar while the AI works on the plan: the quick plan below it is dimmed, and a pill says what is happening and for how long.
struct PlanningOverlay: View {
    var engine: String
    var compact: Bool
    @State private var since = Date()

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let seconds = max(0, Int(context.date.timeIntervalSince(since)))
            HStack(spacing: 10) {
                ProgressView().controlSize(.small)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Planning… \(seconds)s").font(Theme.body.weight(.medium))
                    if !compact { Text(engine).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: Theme.radius))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider))
            .shadow(color: Theme.shadow.opacity(0.15), radius: 10, y: 3)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Planning, \(seconds) seconds")
        }
    }
}
