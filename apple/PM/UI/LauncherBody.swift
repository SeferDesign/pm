import SDCUpdate
import SwiftUI
import SeferUI
import SeferBrand

struct LauncherView: View {
    @Environment(AppSession.self) private var session
    var model: LauncherModel
    var close: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        @Bindable var model = model
        let items = model.items
        let selected = model.selected
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Lucide("search").foregroundStyle(Theme.secondary)
                TextField(model.prompt, text: $model.query)
                    .textFieldStyle(.plain).font(BrandFont.sized(17)).focused($focused)
                    .onSubmit { if let item = model.selected { Task { await model.run(item, close: close) } } }
                if session.overviewError != nil { Chip("API not reachable", tint: Theme.danger) }
            }
            .padding(.horizontal, 16).frame(height: 54)
            Hairline()

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(sections(items), id: \.title) { section in
                            Text(section.title).font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.tertiary).padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 4)
                            ForEach(section.items) { item in
                                LauncherRow(item: item, selected: item.id == model.selection, outlined: model.listMode && item.id == model.selection,
                                            number: model.commandHeld ? model.number(of: item) : nil)
                                    .id(item.id)
                                    .contextMenu { if case .task(let task) = item.kind { TaskMenu(task: task) } }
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
            Hairline()
            HStack(spacing: 14) {
                if let message = model.message {
                    Text(message).font(Theme.small).foregroundStyle(Theme.secondary)
                } else {
                    LauncherHint(keys: "↩", text: hintForReturn(selected))
                    LauncherHint(keys: "⌘↩", text: selected.map(model.startsAgent) == true ? "Start agent" : "Open in pm")
                    LauncherHint(keys: "⇥", text: "Next")
                    if case .task = selected?.kind {
                        LauncherHint(keys: "⌘P", text: "Copy prompt")
                        LauncherHint(keys: "⌘K", text: "Actions")
                    }
                }
                Spacer()
                LauncherHint(keys: "esc", text: "Close")
            }
            .padding(.horizontal, 16).frame(height: 34)
            .background(Theme.sidebar)
            #else
            if let message = model.message {
                Hairline()
                Text(message).font(Theme.small).foregroundStyle(Theme.secondary).padding(.horizontal, 16).frame(height: 34)
            }
            #endif
        }
        #if os(macOS)
        .frame(width: 680, height: 460)
        .floatingCard()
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
            case .return: Task { await model.commandReturn(item, close: close) }; return .handled
            case "k": return model.showActions() ? .handled : .ignored
            default:
                if press.characters == "p" { Task { await model.copyPrompt(item, close: close) }; return .handled }
                return .ignored
            }
        }
    }

    private func hintForReturn(_ item: LauncherItem?) -> String {
        switch item?.kind {
        case .task: model.snooze == .pick ? "Choose" : "Open"
        case .event(let event): event.videoUrl == nil ? "Open" : "Join"
        case .command(.lockDay): "Book"
        case .command(.newTask): "Create"
        case .command(.snoozePick): "Choose"
        case .command(.snoozeUntil): "Snooze"
        case .command(.startNext): "Start"
        case .command(.goTo): "Open"
        case .command(.decide): "Decide"
        case .command(.wrapUp): "Wrap Up"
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
