#if os(macOS)
import AppKit
import SwiftUI
import SeferUI
import SeferBrand

// What `SelectableMarkdown` draws that is not words: chips for links to things in pm, and the boxes of code, tables, alerts and rules.

extension NSAttributedString.Key {
    /// The `MarkdownChip` a stretch of text is.
    static let chip = NSAttributedString.Key("pmChip")
    /// The `MarkdownBox` drawn behind a stretch of text.
    static let box = NSAttributedString.Key("pmBox")
}

/// A link drawn as a chip: what it shows, and its menu.
nonisolated final class MarkdownChip: NSObject {
    let info: TaskChipInfo
    let url: URL
    @MainActor private var opened: (() -> Void)?

    init(info: TaskChipInfo, url: URL) {
        self.info = info
        self.url = url
    }

    override func isEqual(_ object: Any?) -> Bool { (object as? MarkdownChip).map { $0.info == info && $0.url == url } ?? false }
    override var hash: Int { url.hashValue }

    @MainActor func menu(open: @escaping () -> Void) -> NSMenu {
        opened = open
        let menu = NSMenu()
        func add(_ title: String, _ icon: String, _ action: Selector) {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
            item.target = self
            item.image = MarkdownMarks.icon(icon, color: .labelColor)
            menu.addItem(item)
        }
        add("Open", "external-link", #selector(openIt))
        if info.source != nil { add("Open in pm", "panel-right", #selector(openInPM)) }
        add("Copy URL", "link-2", #selector(copyURL))
        add("Copy title", "copy", #selector(copyTitle))
        return menu
    }

    @MainActor @objc private func openIt() { opened?() }
    @MainActor @objc private func openInPM() { Shared.router.openTask(info.id) }
    @MainActor @objc private func copyTitle() { Pasteboard.copy(info.title) }

    /// A pm page's address on the web app, or an issue's own.
    @MainActor @objc private func copyURL() {
        let path: String? = switch info.source == nil ? info.kind : nil {
        case .task: "/tasks/\(info.id)"
        case .client: "/clients/\(info.route ?? "")"
        case .project: "/projects/\(info.id)"
        case .note: "/notes/\(info.id)"
        case nil: nil
        }
        if let path { Task { await Shared.session.copyURL(path: path) } } else { Pasteboard.copy(url.absoluteString) }
    }
}

/// A box behind a stretch of text.
final class MarkdownBox: NSObject {
    enum Kind: Equatable { case code, table, alert(String), rule }
    let kind: Kind

    init(_ kind: Kind) { self.kind = kind }

    func draw(in rect: NSRect) {
        let inner = rect.insetBy(dx: 0.5, dy: 0.5)
        let path = NSBezierPath(roundedRect: inner, xRadius: Theme.radiusSmall, yRadius: Theme.radiusSmall)
        switch kind {
        case .rule:
            NSColor(Theme.divider).setFill()
            NSRect(x: rect.minX, y: rect.midY.rounded(), width: rect.width, height: 1).fill()
        case .code, .table:
            if kind == .code { NSColor(Theme.raised).setFill(); path.fill() }
            NSColor(Theme.divider).setStroke()
            path.stroke()
        case .alert(let kind):
            NSColor(Theme.raised).setFill()
            path.fill()
            NSGraphicsContext.saveGraphicsState()
            path.addClip()
            NSColor(MarkdownAlert(kind).color).setFill()
            NSRect(x: rect.minX, y: rect.minY, width: 3, height: rect.height).fill()
            NSGraphicsContext.restoreGraphicsState()
        }
    }
}

enum MarkdownMarks {
    /// Turns each link with something to show into a chip: its mark, the thing's title, and its source's logo.
    static func chip(_ text: NSMutableAttributedString, chips: [String: TaskChipInfo]) {
        var links: [(URL, NSRange)] = []
        text.enumerateAttribute(.link, in: NSRange(location: 0, length: text.length)) { value, range, _ in
            if let url = value as? URL { links.append((url, range)) }
        }
        for (url, range) in links.reversed() {
            var info = chips[url.absoluteString]
            // A note is not read for its title: its chip keeps the words it was linked with.
            if info == nil, url.scheme == AppLink.scheme, url.host() == "note" || url.host() == "notes", let id = Int(url.lastPathComponent) {
                info = TaskChipInfo(kind: .note, id: id, title: (text.string as NSString).substring(with: range))
            }
            guard let info else { continue }
            var words = text.attributes(at: range.location, effectiveRange: nil)
            words[.foregroundColor] = NSColor(Theme.primary)
            let shared = words.filter { [.font, .link].contains($0.key) }
            let chip = NSMutableAttributedString()
            chip.append(attachment(mark(info), leading: 7, trailing: 5))
            // Holds the mark to the first word when the line wraps.
            chip.append(NSAttributedString(string: "\u{2060}", attributes: [.copyAs: ""]))
            chip.append(title(info.title, attributes: words))
            if let source = info.source, let logo = logo(source) {
                chip.append(NSAttributedString(string: "\u{2060}", attributes: [.copyAs: ""]))
                chip.append(attachment(logo, leading: 5, trailing: 7))
            } else {
                chip.append(NSAttributedString(string: "\u{200A}", attributes: [.kern: 6, .copyAs: ""]))
            }
            chip.addAttributes(shared.merging([.chip: MarkdownChip(info: info, url: url)]) { $1 }, range: NSRange(location: 0, length: chip.length))
            text.replaceCharacters(in: range, with: chip)
        }
    }

    /// The most of a title a chip shows.
    static let titleLimit = 56

    /// A chip's words. They do not break, so a chip that does not fit moves to the next line whole, and a long title is cut short.
    /// Copied, they are the title as it is.
    private static func title(_ title: String, attributes: [NSAttributedString.Key: Any]) -> NSAttributedString {
        func held(_ words: Substring) -> String { words.replacingOccurrences(of: " ", with: "\u{00A0}").replacingOccurrences(of: "-", with: "\u{2011}") }
        guard title.count > titleLimit else { return NSAttributedString(string: held(title[...]), attributes: attributes) }
        let shown = title.prefix(titleLimit - 1)
        let result = NSMutableAttributedString(string: held(shown), attributes: attributes)
        result.append(NSAttributedString(string: "…", attributes: attributes.merging([.copyAs: String(title.dropFirst(shown.count))]) { $1 }))
        return result
    }

    /// An image in a line of text, level with its words, with room around it. It is not copied.
    static func attachment(_ image: NSImage, leading: CGFloat = 0, trailing: CGFloat = 0) -> NSAttributedString {
        let size = image.size
        let padded = NSImage(size: NSSize(width: size.width + leading + trailing, height: size.height), flipped: false) { _ in
            image.draw(in: NSRect(x: leading, y: 0, width: size.width, height: size.height))
            return true
        }
        let attachment = NSTextAttachment()
        attachment.image = padded
        attachment.bounds = NSRect(x: 0, y: -2.5, width: padded.size.width, height: size.height)
        let result = NSMutableAttributedString(attachment: attachment)
        result.addAttribute(.copyAs, value: "", range: NSRange(location: 0, length: result.length))
        return result
    }

    /// A Lucide icon in a color.
    nonisolated static func icon(_ name: String, color: NSColor, size: CGFloat = 13) -> NSImage {
        tinted(NSImage(named: "lucide-\(name)"), color: color, size: size)
    }

    nonisolated private static func tinted(_ image: NSImage?, color: NSColor?, size: CGFloat) -> NSImage {
        NSImage(size: NSSize(width: size, height: size), flipped: false) { rect in
            guard let image else { return true }
            image.draw(in: rect)
            if let color {
                color.set()
                rect.fill(using: .sourceAtop)
            }
            return true
        }
    }

    private static func logo(_ source: String) -> NSImage? {
        let names = ["github": "LogoGitHub", "linear": "LogoLinear", "clickup": "LogoClickUp", "jira": "LogoJira", "bitbucket": "LogoBitbucket"]
        guard let image = names[source].flatMap({ NSImage(named: $0) }) else { return nil }
        return tinted(image, color: image.isTemplate ? NSColor(Theme.secondary) : nil, size: 12)
    }

    private static func mark(_ info: TaskChipInfo) -> NSImage {
        switch info.kind {
        case .client: icon("users", color: NSColor(Color(hex: info.color) ?? Theme.tertiary))
        case .project: icon("folder-kanban", color: NSColor(Theme.secondary))
        case .note: icon("file-text", color: NSColor(Theme.secondary))
        case .task: status(info.state)
        }
    }

    /// `StatusIcon` as an image.
    private static func status(_ state: String, size: CGFloat = 13) -> NSImage {
        NSImage(size: NSSize(width: size, height: size), flipped: false) { rect in
            let ring = NSBezierPath(ovalIn: rect.insetBy(dx: 0.75, dy: 0.75))
            ring.lineWidth = 1.5
            func glyph(_ name: String, _ color: NSColor, _ side: CGFloat) {
                icon(name, color: color, size: side).draw(in: rect.insetBy(dx: (size - side) / 2, dy: (size - side) / 2))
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

/// A code block's language and the button that copies it, over its top right corner.
struct MarkdownCopyButton: View {
    var text: String
    var language: String
    @State private var copied = false

    var body: some View {
        HStack(spacing: 2) {
            if !language.isEmpty { Text(language).font(BrandFont.sized(10, .caption2, design: .monospaced)).foregroundStyle(Theme.tertiary) }
            Button {
                Pasteboard.copy(text)
                copied = true
                Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
            } label: { Lucide(copied ? "check" : "copy", size: 12).frame(width: 22, height: 20).contentShape(Rectangle()) }
                .buttonStyle(.hoverIcon).foregroundStyle(Theme.secondary)
                .accessibilityLabel("Copy the code")
                .help("Copy the code")
        }
        .fixedSize()
    }
}
#endif
