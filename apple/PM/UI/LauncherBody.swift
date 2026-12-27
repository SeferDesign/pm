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
            PaletteField(model.prompt, text: $model.query, focused: $focused, onSubmit: { if let item = model.selected { Task { await model.run(item, close: close) } } }) {
                if session.overviewError != nil { Chip("API not reachable", tint: Theme.danger) }
            }
            Hairline()

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(sections(items), id: \.title) { section in
                            PaletteSectionTitle(section.title)
                            ForEach(section.items) { item in
                                LauncherRow(item: item, selected: item.id == model.selection, outlined: model.listMode && item.id == model.selection,
                                            number: model.commandHeld ? model.number(of: item) : nil, verb: item.id == model.selection ? hintForReturn(item) : nil)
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

            if let message = model.message {
                Hairline()
                Text(message).font(Theme.small).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, PaletteMetrics.inset).frame(height: 34)
            }
        }
        #if os(macOS)
        .frame(width: 680, height: 460)
        .floatingCard(radius: 18)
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
