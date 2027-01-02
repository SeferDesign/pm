#if os(macOS)
import AppKit
import SwiftUI
import SeferUI
import SeferBrand

// What a chip for a link to something in pm shows in a chat's answer. `SeferUI` draws it.

extension MarkdownChips {
    /// The chips of what has been read, by the address each link now has. A note is not read for its title: its chip keeps the
    /// words it was linked with.
    static func pm(_ tasks: [TaskLink.Target: TaskChipInfo]) -> MarkdownChips {
        var chips: [String: TaskChipInfo] = [:]
        for (target, info) in tasks {
            switch target {
            case .task(let id): chips["\(AppLink.scheme)://task/\(id)"] = info
            case .client(let slug): chips["\(AppLink.scheme)://client/\(slug)"] = info
            case .project: if let route = info.route { chips["\(AppLink.scheme)://project/\(route)"] = info }
            case .source(let address): chips[address] = info
            case .note: break
            }
        }
        return pm(chips)
    }

    static func pm(_ chips: [String: TaskChipInfo]) -> MarkdownChips {
        let byURL = chips.compactMap { address, info in URL(string: address).map { (address, info.chip($0)) } }
        return MarkdownChips(Dictionary(uniqueKeysWithValues: byURL)) { url, words in
            guard url.scheme == AppLink.scheme, url.host() == "note" || url.host() == "notes", let id = Int(url.lastPathComponent) else { return nil }
            return TaskChipInfo(kind: .note, id: id, title: words).chip(url)
        }
    }
}

extension TaskChipInfo {
    func chip(_ url: URL) -> MarkdownChip {
        let info = self
        var menu: [MarkdownChipAction] = []
        if source != nil { menu.append(MarkdownChipAction("Open in pm", icon: "panel-right") { Shared.router.openTask(info.id) }) }
        menu.append(MarkdownChipAction("Copy URL", icon: "link-2") { info.copyURL(url) })
        menu.append(MarkdownChipAction("Copy title", icon: "copy") { Pasteboard.copy(info.title) })
        // An issue at its source opens in that source's app when it is installed.
        var destination: (@MainActor @Sendable (URL) -> URL)?
        var logo: (@MainActor @Sendable () -> NSImage?)?
        if let source {
            destination = { SourceLinks.destination(for: $0, source: source) }
            logo = { ChipMarks.logo(source) }
        }
        return MarkdownChip(url: url, title: title, value: info, mark: { ChipMarks.mark(info) },
                            logo: logo, menu: menu, destination: destination)
    }

    /// A pm page's address on the web app, or an issue's own.
    private func copyURL(_ url: URL) {
        let path: String? = switch source == nil ? kind : nil {
        case .task: "/tasks/\(id)"
        case .client: "/clients/\(route ?? "")"
        case .project: "/projects/\(id)"
        case .note: "/notes/\(id)"
        case nil: nil
        }
        if let path { Task { await Shared.session.copyURL(path: path) } } else { Pasteboard.copy(url.absoluteString) }
    }
}

private enum ChipMarks {
    static func logo(_ source: String) -> NSImage? {
        let names = ["github": "LogoGitHub", "linear": "LogoLinear", "clickup": "LogoClickUp", "jira": "LogoJira", "bitbucket": "LogoBitbucket"]
        guard let image = names[source].flatMap({ NSImage(named: $0) }) else { return nil }
        let size: CGFloat = 12
        let color = image.isTemplate ? NSColor(Theme.secondary) : nil
        return NSImage(size: NSSize(width: size, height: size), flipped: false) { rect in
            image.draw(in: rect)
            if let color {
                color.set()
                rect.fill(using: .sourceAtop)
            }
            return true
        }
    }

    static func mark(_ info: TaskChipInfo) -> NSImage {
        switch info.kind {
        case .client: MarkdownMarks.icon("users", color: NSColor(Color(hex: info.color) ?? Theme.tertiary))
        case .project: MarkdownMarks.icon("folder-kanban", color: NSColor(Theme.secondary))
        case .note: MarkdownMarks.icon("file-text", color: NSColor(Theme.secondary))
        case .task: status(info.state)
        }
    }

    /// `StatusIcon` as an image.
    private static func status(_ state: String, size: CGFloat = 13) -> NSImage {
        NSImage(size: NSSize(width: size, height: size), flipped: false) { rect in
            let ring = NSBezierPath(ovalIn: rect.insetBy(dx: 0.75, dy: 0.75))
            ring.lineWidth = 1.5
            func glyph(_ name: String, _ color: NSColor, _ side: CGFloat) {
                MarkdownMarks.icon(name, color: color, size: side).draw(in: rect.insetBy(dx: (size - side) / 2, dy: (size - side) / 2))
            }
            switch state {
            case "done":
                NSColor(Theme.done).setFill()
                NSBezierPath(ovalIn: rect).fill()
                glyph("check", NSColor(Theme.onAccent), size * 0.6)
            case "dropped":
                NSColor(Theme.tertiary).setStroke()
                ring.stroke()
                glyph("x", NSColor(Theme.tertiary), size * 0.55)
            case "active":
                NSColor(Theme.inProgress).set()
                ring.stroke()
                let half = NSBezierPath()
                let centre = NSPoint(x: rect.midX, y: rect.midY)
                half.move(to: centre)
                half.appendArc(withCenter: centre, radius: size / 2 - 0.75, startAngle: 90, endAngle: 270, clockwise: true)
                half.fill()
            default:
                NSColor(Theme.tertiary).setStroke()
                ring.stroke()
            }
            return true
        }
    }
}
#endif
