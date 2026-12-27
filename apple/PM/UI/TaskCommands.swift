#if os(macOS)
import SwiftUI
import SeferUI
import SeferBrand

/// The menu bar's Task menu: the main actions on the open task, or the one the keyboard is on.
struct TaskCommands: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    var body: some View {
        items.menuIcons()
    }

    @ViewBuilder private var items: some View {
        let task = router.activeTask
        let open = task.map { !$0.isDone } ?? false
        Button("Mark Done", icon: "check") { if let task { Task { await session.markDone(task, leaving: router) } } }
            .keyboardShortcut("d", modifiers: [.command, .shift]).disabled(!open || task?.canChangeStatus != true)
        Button(task?.focus == true ? "Remove from Focus" : "Focus", icon: "target") { if let task { Task { await session.update(task, focus: !task.focus) } } }
            .keyboardShortcut("f", modifiers: [.command, .shift]).disabled(!open)
        Divider()
        Button("Start Agent", icon: "rocket") { if let task { Task { await session.launch(task: task) } } }
            .keyboardShortcut("a", modifiers: [.command, .shift]).disabled(!open)
        Button("Open in Terminal", icon: "square-terminal") { if let task { Task { await session.launch(task: task, action: "terminal") } } }
            .keyboardShortcut("t", modifiers: [.command, .control]).disabled(task == nil)
        Button("Open in Editor", icon: "code-xml") { if let task { Task { await session.launch(task: task, action: "editor") } } }
            .keyboardShortcut("e", modifiers: [.command, .control]).disabled(task == nil)
        Button("Copy as Prompt", icon: "clipboard") { if let task { Task { await session.copyPrompt(task) } } }
            .keyboardShortcut("c", modifiers: [.command, .shift]).disabled(task == nil)
        Divider()
        if let task, let url = task.url.flatMap(URL.init(string:)) {
            Button { NSWorkspace.shared.open(SourceLinks.destination(for: url, source: task.source)) } label: { Label("Open in \(task.sourceName)", source: task.source) }
                .keyboardShortcut("o", modifiers: [.command, .shift])
        } else {
            Button("Open in Source", icon: "external-link") {}.disabled(true)
        }
    }
}

/// What the menu bar's Format menu does to the note in front.
struct NoteFormatActions {
    enum Action { case bold, italic, link, checklist, preview }
    var preview: Bool
    var perform: (Action) -> Void
}

extension FocusedValues {
    @Entry var noteFormat: NoteFormatActions?
}

/// View → Hide Sidebar, ⌘B. In the note editor ⌘B is still Bold: the text view takes it before the menu does (`PasteTextView`).
struct SidebarCommand: View {
    @AppStorage(MacSidebar.hiddenKey) private var hidden = false

    var body: some View {
        Button(hidden ? "Show Sidebar" : "Hide Sidebar", icon: "panel-left") { hidden.toggle() }.keyboardShortcut("b")
    }
}

struct FormatCommands: View {
    @FocusedValue(\.noteFormat) private var note

    var body: some View {
        Group {
            // No ⌘B here: it is Hide Sidebar's in the menu, and a key two items claim goes to only one. The editor handles its own.
            Button("Bold", icon: "bold") { note?.perform(.bold) }
            Button("Italic", icon: "italic") { note?.perform(.italic) }.keyboardShortcut("i")
            Button("Link", icon: "link") { note?.perform(.link) }.keyboardShortcut("k", modifiers: [.command, .shift])
            Button("Checklist", icon: "list-checks") { note?.perform(.checklist) }.keyboardShortcut("l", modifiers: [.command, .shift])
            Divider()
            Button(note?.preview == true ? "Edit" : "Preview", icon: note?.preview == true ? "pencil" : "eye") { note?.perform(.preview) }.keyboardShortcut("p", modifiers: [.command, .shift])
        }
        .menuIcons()
        .disabled(note == nil)
    }
}
#endif
