import SwiftUI

/// One line in the launcher.
struct LauncherItem: Identifiable, Hashable {
    enum Kind: Hashable {
        case task(PMTask)
        case command(Command)
        case project(Project)
        case client(Client)
        case planBlock(PlanBlock)
    }

    enum Command: Hashable {
        case newTask, planDay, planWeek, reviewDay, lockDay, planTomorrow, sync, openApp
        case goTo(Route)
    }

    var id: String
    var section: String
    var title: String
    var subtitle: String?
    /// Shown at the right of the line, dimmed: a shortcut.
    var trailing: String?
    var icon: String
    var tint: Color = Theme.secondary
    var kind: Kind
}

/// What the launcher shows and does. Without a query: the day's agenda options and the tasks that matter now. With one: matches.
@Observable
final class LauncherModel {
    var query = "" { didSet { if query != oldValue { Task { await search() } } } }
    var selection: String?
    private(set) var results: SearchResults = .empty
    private(set) var overview: Overview?
    private(set) var todaysPlan: Plan?
    private(set) var dueToday: [PMTask] = []
    private(set) var message: String?
    /// Counts the times the launcher was brought up, so the view can put the cursor in the field each time.
    private(set) var focusRequests = 0
    private var searchTask: Task<Void, Never>?

    /// Asks the view to put the cursor in the field; call it once the window is on screen and key.
    func requestFocus() { focusRequests += 1 }

    func reset() {
        query = ""
        results = .empty
        message = nil
        selection = nil
    }

    func refresh() async {
        let session = Shared.session
        overview = try? await session.get("/overview") as Overview
        dueToday = ((try? await session.get("/tasks", query: ["scheduled": "true", "limit": "200"]) as [PMTask]) ?? [])
            .filter { ($0.scheduledDay ?? "9999") <= Day.today() }
        let today = Day.today()
        if let listing = try? await session.get("/plans", query: ["date": today, "kind": "day"]) as [PlanListing],
           let newest = listing.filter({ $0.status != "discarded" }).max(by: { $0.id < $1.id }) {
            todaysPlan = try? await session.get("/plans/\(newest.id)") as Plan
        } else {
            todaysPlan = nil
        }
        if selection == nil { selection = items.first?.id }
    }

    private func search() async {
        searchTask?.cancel()
        let text = query.trimmingCharacters(in: .whitespaces)
        guard text.count >= 2 else { results = .empty; selection = items.first?.id; return }
        searchTask = Task {
            try? await Task.sleep(for: .milliseconds(180))
            guard !Task.isCancelled else { return }
            let found = (try? await Shared.session.get("/search", query: ["q": text]) as SearchResults) ?? .empty
            guard !Task.isCancelled else { return }
            results = found
            selection = items.first?.id
        }
    }

    // MARK: Items

    private var commands: [LauncherItem] {
        let planned = todaysPlan.map { !$0.isDrafting } ?? false
        var list: [LauncherItem] = []
        list.append(.init(id: "cmd-new-task", section: "Create", title: "New task", subtitle: "At GitHub, ClickUp or Linear", trailing: newTaskShortcut, icon: "circle-plus", tint: Theme.accent, kind: .command(.newTask)))
        if let plan = todaysPlan, !plan.isDrafting {
            list.append(.init(id: "cmd-review", section: "Agenda", title: plan.isLocked ? "Open today's plan" : "Review today's plan",
                              subtitle: "\(Clock.duration(plan.blocks.reduce(0) { $0 + $1.minutes })) across \(plan.blocks.count) \(plan.blocks.count == 1 ? "block" : "blocks")\(plan.isLocked ? ", on your calendar" : "")",
                              icon: "calendar-clock", tint: Theme.accent, kind: .command(.reviewDay)))
            if !plan.isLocked && !plan.blocks.isEmpty {
                list.append(.init(id: "cmd-lock", section: "Agenda", title: "Approve & book today's plan", subtitle: "Adds the blocks to your calendar", icon: "calendar-plus", tint: Theme.success, kind: .command(.lockDay)))
            }
        }
        if !planned {
            list.append(.init(id: "cmd-plan-day", section: "Agenda", title: todaysPlan?.isDrafting == true ? "AI is planning today…" : "Plan my day", subtitle: "From your calendars and tasks, with AI", icon: "sparkles", tint: Theme.accent, kind: .command(.planDay)))
        }
        list.append(.init(id: "cmd-plan-week", section: "Agenda", title: "Plan my week", subtitle: "Monday to Friday, around your meetings", icon: "calendar", kind: .command(.planWeek)))
        list.append(.init(id: "cmd-plan-tomorrow", section: "Agenda", title: "Plan tomorrow", subtitle: nil, icon: "sunrise", kind: .command(.planTomorrow)))
        list.append(.init(id: "cmd-sync", section: "Commands", title: "Sync all sources", subtitle: nil, icon: "refresh-cw", kind: .command(.sync)))
        #if os(macOS)
        list.append(.init(id: "cmd-open", section: "Commands", title: "Open pm", subtitle: "The full app", icon: "app-window", kind: .command(.openApp)))
        #endif
        return list
    }

    /// The pages of the app, for typing a name and going there. Not listed until you type.
    private var pages: [LauncherItem] {
        Route.allCases.map { route in
            LauncherItem(id: "page-\(route.rawValue)", section: "Go to", title: route.title, subtitle: "Open the page", icon: route.icon, kind: .command(.goTo(route)))
        }
    }

    /// What opens the New task form from any app (Mac only).
    private var newTaskShortcut: String? {
        #if os(macOS)
        ShortcutSettings.shared.shortcut(.newTask)?.display
        #else
        nil
        #endif
    }

    private func taskItem(_ task: PMTask, section: String) -> LauncherItem {
        LauncherItem(id: "task-\(section)-\(task.id)", section: section, title: task.title,
                     subtitle: [task.clientName, task.projectName, task.dueText].compactMap { $0 }.joined(separator: " · "),
                     icon: task.isActive ? "circle-dot" : "circle-dashed", tint: task.isActive ? Theme.inProgress : task.isOverdue ? Theme.danger : Theme.secondary, kind: .task(task))
    }

    var items: [LauncherItem] {
        let text = query.trimmingCharacters(in: .whitespaces).lowercased()
        if text.isEmpty {
            var list = commands
            if let plan = todaysPlan, !plan.isDrafting {
                list += plan.blocks.prefix(5).map { block in
                    LauncherItem(id: "block-\(block.id)", section: "Today's plan", title: block.title, subtitle: "\(Clock.label(block.startLocal))–\(Clock.label(block.endLocal))",
                                 icon: block.onCalendar ? "calendar-check" : "clock", kind: .planBlock(block))
                }
            }
            var seen = Set<Int>()
            func unique(_ tasks: [PMTask]) -> [PMTask] { tasks.filter { seen.insert($0.id).inserted } }
            let agents = unique((overview?.agents ?? []).filter { $0.threadStatus == "needs_you" })
            list += agents.map { taskItem($0, section: "Needs you") }
            list += unique(overview?.focus ?? []).map { taskItem($0, section: "Focus") }
            list += unique(dueToday).prefix(8).map { taskItem($0, section: "Due or planned") }
            list += unique(overview?.active ?? []).prefix(8).map { taskItem($0, section: "In progress") }
            return list
        }
        var list = (commands + pages).filter { ($0.title + " " + ($0.subtitle ?? "")).lowercased().contains(text) }
        list += results.tasks.map { taskItem($0, section: "Tasks") }
        list += results.projects.map { LauncherItem(id: "project-\($0.id)", section: "Projects", title: $0.name, subtitle: $0.clientName, icon: "folder-kanban", kind: .project($0)) }
        list += results.clients.map { LauncherItem(id: "client-\($0.id)", section: "Clients", title: $0.name, subtitle: nil, icon: "users", kind: .client($0)) }
        return list
    }

    func move(_ offset: Int) {
        let list = items
        guard !list.isEmpty else { return }
        let index = list.firstIndex { $0.id == selection } ?? (offset > 0 ? -1 : list.count)
        selection = list[min(max(index + offset, 0), list.count - 1)].id
    }

    var selected: LauncherItem? { items.first { $0.id == selection } }

    // MARK: Running things

    /// ↩: what the line is for. A task starts an agent on it; a command runs; a project or client opens in the app.
    func run(_ item: LauncherItem, close: () -> Void) async {
        let session = Shared.session
        let router = Shared.router
        switch item.kind {
        case .task(let task):
            close()
            // The question about which folder is asked in the main window.
            if (task.projectRepos ?? []).count > 1 { MainWindow.show() }
            await session.launch(task: task)
        case .planBlock(let block):
            if let id = block.taskId { router.openTask(id) }
            close()
            MainWindow.show()
        case .project(let project):
            router.open(.project("\(project.clientSlug ?? "")/\(project.slug)"))
            close()
            MainWindow.show()
        case .client(let client):
            router.open(.client(client.slug))
            close()
            MainWindow.show()
        case .command(let command):
            await runCommand(command, close: close)
        }
    }

    /// ⌘↩: open it in the app instead.
    func open(_ item: LauncherItem, close: () -> Void) {
        let router = Shared.router
        switch item.kind {
        case .task(let task): router.show(.tasks); router.select(task)
        case .planBlock(let block): if let id = block.taskId { router.openTask(id) }
        case .project(let project): router.open(.project("\(project.clientSlug ?? "")/\(project.slug)"))
        case .client(let client): router.open(.client(client.slug))
        case .command(let command):
            switch command {
            case .newTask: close(); presentNewTask(); return
            case .goTo(let route): router.show(route)
            case .planWeek: router.openPlan(kind: "week", date: Day.today())
            case .planTomorrow: router.openPlan(kind: "day", date: Day.adding(1, to: Day.today()))
            default: router.openPlan(kind: "day", date: Day.today())
            }
        }
        close()
        MainWindow.show()
    }

    func copyPrompt(_ item: LauncherItem, close: () -> Void) async {
        guard case .task(let task) = item.kind else { return }
        await Shared.session.copyPrompt(task)
        close()
    }

    /// The Mac opens the form in a window of its own; on iPhone and iPad it is a sheet over the app.
    private func presentNewTask() {
        Shared.router.startNewTask()
    }

    private func runCommand(_ command: LauncherItem.Command, close: () -> Void) async {
        let session = Shared.session
        let router = Shared.router
        switch command {
        case .newTask:
            close()
            presentNewTask()
        case .goTo(let route):
            router.show(route)
            close()
            MainWindow.show()
        case .planDay, .planTomorrow, .planWeek:
            let kind = command == .planWeek ? "week" : "day"
            let date = command == .planTomorrow ? Day.adding(1, to: Day.today()) : Day.today()
            message = "Planning…"
            do {
                let plan: Plan = try await session.client().send("POST", "/plans", body: PlanCreate(kind: kind, date: date, instruction: nil, claude: true, engine: DevicePlanner.engine))
                DevicePlanner.start(plan, session: session)
                session.didChangeData()
                router.openPlan(kind: kind, date: date)
                close()
                MainWindow.show()
            } catch {
                message = error.localizedDescription
            }
        case .reviewDay:
            router.openPlan(kind: "day", date: Day.today())
            close()
            MainWindow.show()
        case .lockDay:
            guard let plan = todaysPlan else { return }
            message = "Booking…"
            do {
                let locked: Plan = try await session.client().send("POST", "/plans/\(plan.id)/lock")
                session.didChangeData()
                session.show(.success, "Added \(locked.blocks.count) \(locked.blocks.count == 1 ? "event" : "events") to your calendar")
                close()
            } catch {
                message = error.localizedDescription
            }
        case .sync:
            close()
            await session.sync()
        case .openApp:
            close()
            MainWindow.show()
        }
    }
}

struct LauncherView: View {
    @Environment(AppSession.self) private var session
    var model: LauncherModel
    var close: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        @Bindable var model = model
        let items = model.items
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Lucide("search").foregroundStyle(Theme.secondary)
                TextField("Search tasks and projects, or plan your day", text: $model.query)
                    .textFieldStyle(.plain).font(.system(size: 17)).focused($focused)
                    .onSubmit { if let item = model.selected { Task { await model.run(item, close: close) } } }
                if session.overviewError != nil { Chip("API not reachable", tint: Theme.danger) }
            }
            .padding(.horizontal, 16).frame(height: 54)
            Divider().overlay(Theme.divider)

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(sections(items), id: \.title) { section in
                            Text(section.title).font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 4)
                            ForEach(section.items) { item in
                                LauncherRow(item: item, selected: item.id == model.selection)
                                    .id(item.id)
                                    .onTapGesture { Task { await model.run(item, close: close) } }
                                    .onHover { if $0 { model.selection = item.id } }
                            }
                        }
                        if items.isEmpty { EmptyNote(text: model.query.isEmpty ? "Loading…" : "No matches.") }
                    }
                    .padding(.bottom, 8)
                }
                .onChange(of: model.selection) { _, id in if let id { proxy.scrollTo(id) } }
            }

            #if os(macOS)
            Divider().overlay(Theme.divider)
            HStack(spacing: 14) {
                if let message = model.message {
                    Text(message).font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    Hint(keys: "↩", text: hintForReturn(model.selected))
                    Hint(keys: "⌘↩", text: "Open in pm")
                    if case .task = model.selected?.kind { Hint(keys: "⌘P", text: "Copy prompt") }
                }
                Spacer()
                Hint(keys: "esc", text: "Close")
            }
            .padding(.horizontal, 16).frame(height: 34)
            #else
            if let message = model.message {
                Divider().overlay(Theme.divider)
                Text(message).font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 16).frame(height: 34)
            }
            #endif
        }
        #if os(macOS)
        .frame(width: 680, height: 460)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        .background(Theme.canvas.opacity(0.82), in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.divider))
        #else
        .background(Theme.canvas)
        #endif
        #if os(macOS)
        .onAppear { focused = true }
        // The panel is made once and shown again and again, so onAppear is not enough: each showing asks for the field again (and
        // lets go of it first, as it still counts as focused from the last time).
        .onChange(of: model.focusRequests) { _, _ in
            focused = false
            DispatchQueue.main.async { focused = true }
        }
        #endif
        .onKeyPress(.downArrow) { model.move(1); return .handled }
        .onKeyPress(.upArrow) { model.move(-1); return .handled }
        .onKeyPress(.escape) { close(); return .handled }
        .onKeyPress(phases: .down) { press in
            guard press.modifiers.contains(.command), let item = model.selected else { return .ignored }
            switch press.key {
            case .return: model.open(item, close: close); return .handled
            default:
                if press.characters == "p" { Task { await model.copyPrompt(item, close: close) }; return .handled }
                return .ignored
            }
        }
    }

    private func hintForReturn(_ item: LauncherItem?) -> String {
        switch item?.kind {
        case .task: "Start Agent"
        case .command(.lockDay): "Book"
        case .command(.newTask): "Create"
        case .command(.goTo): "Open"
        case .command: "Run"
        case .some: "Open"
        case nil: "Run"
        }
    }

    private func sections(_ items: [LauncherItem]) -> [(title: String, items: [LauncherItem])] {
        var result: [(title: String, items: [LauncherItem])] = []
        for item in items {
            if let index = result.firstIndex(where: { $0.title == item.section }) { result[index].items.append(item) } else { result.append((item.section, [item])) }
        }
        return result
    }
}

struct LauncherRow: View {
    var item: LauncherItem
    var selected: Bool

    var body: some View {
        HStack(spacing: 10) {
            Lucide(item.icon, size: 14 * Theme.scale).foregroundStyle(item.tint).frame(width: 22)
            #if os(macOS)
            Text(item.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
            if let subtitle = item.subtitle, !subtitle.isEmpty { Text(subtitle).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            Spacer()
            if let trailing = item.trailing { Text(trailing).font(Theme.small).foregroundStyle(Theme.tertiary) }
            #else
            // A phone has no room for both on one line: the title, then what it is.
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
                if let subtitle = item.subtitle, !subtitle.isEmpty { Text(subtitle).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            }
            Spacer()
            #endif
        }
        .padding(.horizontal, 10).frame(minHeight: Theme.scale > 1 ? 46 : 34)
        .background(selected ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 7))
        .padding(.horizontal, 6)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct Hint: View {
    var keys: String
    var text: String
    var body: some View {
        HStack(spacing: 5) {
            Text(keys).font(Theme.tiny.weight(.medium)).padding(.horizontal, 5).padding(.vertical, 1).background(Theme.hover, in: RoundedRectangle(cornerRadius: 4))
            Text(text).font(Theme.tiny)
        }
        .foregroundStyle(Theme.secondary)
    }
}
