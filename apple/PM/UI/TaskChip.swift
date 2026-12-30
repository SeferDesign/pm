import SwiftUI
import SeferUI
import SeferBrand

/// A link shown as a chip, the whole chip a button. A pm task: its state as a circle and its title; a client: its name in its color; a
/// project: its name. Each opens in the app. An issue at its source opens where it was linked (in its app when it is installed) and
/// carries its source's logo.
struct TaskChip: View {
    var info: TaskChipInfo?
    var target: TaskLink.Target
    @Environment(\.openURL) private var openURL
    @State private var hovering = false

    private var placeholder: String {
        switch target {
        case .task(let id): "Task \(id)"
        case .client(let slug): slug
        case .project(let id): "Project \(id)"
        case .note(let id): "Note \(id)"
        case .source: "Loading…"
        }
    }

    private func open() {
        switch target {
        case .task(let id): Shared.router.openTask(id)
        case .client(let slug): Shared.router.open(.client(slug))
        case .project: if let route = info?.route { Shared.router.open(.project(route)) }
        case .note(let id): Shared.router.open(.note(id))
        case .source(let address):
            guard let url = URL(string: address) else { return }
            openURL(SourceLinks.destination(for: url, source: info?.source ?? ""))
        }
    }

    @ViewBuilder private var mark: some View {
        switch info?.kind ?? kindOfTarget {
        case .client: Lucide("users", size: 13).foregroundStyle(Color(hex: info?.color) ?? Theme.tertiary)
        case .project: Lucide("folder-kanban", size: 13).foregroundStyle(Theme.secondary)
        case .task: StatusIcon(state: info?.state ?? "open", size: 14)
        case .note: Lucide("file-text", size: 13).foregroundStyle(Theme.secondary)
        }
    }

    private var kindOfTarget: TaskChipInfo.Kind {
        switch target {
        case .client: .client
        case .project: .project
        default: .task
        }
    }

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                mark
                Text(info?.title ?? placeholder).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
                if let source = info?.source { SourceLogo(source: source, size: 12).opacity(0.75) }
            }
            .padding(.horizontal, 9).padding(.vertical, 4)
            .background(hovering ? Theme.hover : Theme.raised, in: Capsule())
            .overlay(Capsule().strokeBorder(hovering ? Theme.tertiary : Theme.divider))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        #if os(macOS)
        .pointerStyle(.link)
        #endif
        .accessibilityLabel(label)
        .accessibilityHint(info?.source == nil ? "Opens it" : "Opens the issue")
        .contextMenu {
            Group {
                Button { open() } label: {
                    if let source = info?.source { Label("Open", source: source) } else { Label("Open", menuIcon: "external-link") }
                }
                if let info, info.source != nil { Button("Open in pm", icon: "panel-right") { Shared.router.openTask(info.id) } }
                Button("Copy URL", icon: "link-2") { copyURL() }
                if let title = info?.title { Button("Copy title", icon: "copy") { Pasteboard.copy(title) } }
            }
            .menuIcons()
        }
    }

    private var label: String {
        guard let info else { return placeholder }
        switch info.kind {
        case .task: return "\(info.title), \(StatusIcon.name(info.state))"
        case .client: return "\(info.title), client"
        case .project: return "\(info.title), project"
        case .note: return "\(info.title), note"
        }
    }

    /// A pm page's address on the web app, or the link an issue at its source was written with.
    private func copyURL() {
        if let path = target.webPath { Task { await Shared.session.copyURL(path: path) } } else if case .source(let address) = target { Pasteboard.copy(address) }
    }
}
