import SwiftUI
import SeferUI
import SeferBrand

/// One block of a Markdown text.
nonisolated enum MarkdownBlock: Equatable, Sendable {
    case heading(level: Int, text: String)
    case paragraph(String)
    /// A fenced block, with the language written after its fence (empty when it has none).
    case code(String, language: String = "")
    case quote(String)
    /// GitHub's alert, a quote whose first line is `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]`: its kind (lower case) and text.
    case alert(kind: String, text: String)
    case item(marker: String, text: String, indent: Int)
    /// A checklist item: `line` is its (1-based) line of the source, so ticking it can change that line.
    case task(checked: Bool, text: String, indent: Int, line: Int)
    /// A pipe table: its header cells, how each column is aligned, and its rows (each as many cells as there are columns).
    case table(header: [String], aligns: [MarkdownAlign], rows: [[String]])
    /// A picture on a line of its own (`![alt](address)`, or the address of one): a thumbnail that opens in a lightbox.
    case image(alt: String, url: String)
    case rule
}

extension EnvironmentValues {
    /// Told of a link clicked in Markdown before it opens; false stops it.
    @Entry var onOpenLink: ((URL) -> Bool)? = nil
}

/// How an alert of each kind looks.
struct MarkdownAlert {
    var title: String
    var icon: String
    var color: Color

    init(_ kind: String) {
        (title, icon, color) = switch kind {
        case "tip": ("Tip", "lightbulb", Theme.success)
        case "important": ("Important", "message-square-warning", Theme.primary)
        case "warning": ("Warning", "triangle-alert", Theme.inProgress)
        case "caution": ("Caution", "circle-alert", Theme.danger)
        default: ("Note", "info", Theme.accent)
        }
    }
}

/// How a table's column is aligned (`:--`, `:-:`, `--:`; none is leading).
nonisolated enum MarkdownAlign: Equatable, Sendable { case leading, center, trailing }

/// A small Markdown reader for text that comes from other systems (an issue body, a description): headings, paragraphs,
/// lists and checklists, quotes and GitHub's alerts, fenced code, tables (a grid, as the web app draws them) and rules. Inline styling (bold, italic, code,
/// links) is left to `AttributedString`. HTML is not interpreted.
nonisolated enum MarkdownParser {
    static func blocks(_ source: String) -> [MarkdownBlock] {
        var blocks: [MarkdownBlock] = []
        var paragraph: [String] = []
        var quote: [String] = []
        var header: [String]?
        var aligns: [MarkdownAlign] = []
        var rows: [[String]] = []
        var code: [String]?
        var fence = ""
        var language = ""
        // The line holding a table's |---|---| row, which was read along with the header above it.
        var delimiter = -1
        // The widths of the indents of the lists being nested (2 or 4 spaces, or a tab, each step in one level).
        var levels: [Int] = []

        func flush() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: " ").replacingOccurrences(of: "\n ", with: "\n").trimmingCharacters(in: .newlines))); paragraph = [] }
            if !quote.isEmpty { blocks.append(alert(in: quote) ?? .quote(quote.joined(separator: "\n"))); quote = [] }
            if let head = header { blocks.append(.table(header: head, aligns: aligns, rows: rows)); header = nil; rows = [] }
        }

        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        for (index, line) in lines.enumerated() {
            if index == delimiter { continue }
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if var open = code {
                if trimmed.hasPrefix(fence) { blocks.append(.code(open.joined(separator: "\n"), language: language)); code = nil } else { open.append(line); code = open }
                continue
            }
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                flush()
                fence = String(trimmed.prefix(3))
                language = String(trimmed.drop(while: { $0 == "`" || $0 == "~" }).prefix(while: { !$0.isWhitespace && $0 != "{" }))
                code = []
                continue
            }
            if trimmed.isEmpty { flush(); continue }
            if listItem(line, number: index + 1) == nil { levels = [] }
            if header != nil, trimmed.contains("|") {
                // A row of the table: as many cells as it has columns, the extra ones dropped and the missing ones empty.
                rows.append((cells(trimmed) + Array(repeating: "", count: aligns.count)).prefix(aligns.count).map { $0 })
                continue
            }
            if trimmed.contains("|"), lines.indices.contains(index + 1), let columns = alignments(lines[index + 1]), cells(trimmed).count == columns.count {
                flush()
                header = cells(trimmed)
                aligns = columns
                delimiter = index + 1
                continue
            }
            if let level = headingLevel(trimmed) {
                flush()
                blocks.append(.heading(level: level, text: String(trimmed.drop(while: { $0 == "#" })).trimmingCharacters(in: .whitespaces)))
            } else if trimmed.allSatisfy({ "-*_ ".contains($0) }) && trimmed.filter({ $0 != " " }).count >= 3 && Set(trimmed.filter { $0 != " " }).count == 1 {
                flush()
                blocks.append(.rule)
            } else if trimmed.hasPrefix(">") {
                if !paragraph.isEmpty || header != nil { flush() }
                quote.append(String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces))
            } else if let item = listItem(line, number: index + 1) {
                flush()
                blocks.append(nested(item, levels: &levels))
            } else if let picture = MarkdownImage.parse(trimmed) {
                flush()
                blocks.append(.image(alt: picture.alt, url: picture.url))
            } else {
                if !quote.isEmpty || header != nil { flush() }
                // Two spaces at a line's end are a line break (the headers of a task made from an email); other lines run on.
                paragraph.append(line.hasSuffix("  ") ? trimmed + "\n" : trimmed)
            }
        }
        if let open = code { blocks.append(.code(open.joined(separator: "\n"), language: language)) }
        flush()
        return blocks
    }

    /// The alert a quote's lines open with (`> [!NOTE]`), or nil for an ordinary quote.
    private static func alert(in quote: [String]) -> MarkdownBlock? {
        guard let first = quote.first?.trimmingCharacters(in: .whitespaces), first.hasPrefix("[!"), first.hasSuffix("]") else { return nil }
        let kind = first.dropFirst(2).dropLast().lowercased()
        guard alertKinds.contains(kind) else { return nil }
        return .alert(kind: kind, text: quote.dropFirst().joined(separator: "\n"))
    }

    static let alertKinds = ["note", "tip", "important", "warning", "caution"]

    /// A table row's cells: the outer pipes dropped, split at the pipes that are not escaped (`\|`).
    static func cells(_ line: String) -> [String] {
        var text = line.trimmingCharacters(in: .whitespaces)
        if text.hasPrefix("|") { text.removeFirst() }
        if text.hasSuffix("|"), !text.hasSuffix("\\|") { text.removeLast() }
        var cells: [String] = []
        var current = ""
        var escaped = false
        for character in text {
            if escaped {
                // An escaped pipe is a pipe in the cell; any other escape stays for the inline reader.
                current += character == "|" ? "|" : "\\\(character)"
                escaped = false
            } else if character == "\\" {
                escaped = true
            } else if character == "|" {
                cells.append(current.trimmingCharacters(in: .whitespaces)); current = ""
            } else {
                current.append(character)
            }
        }
        if escaped { current += "\\" }
        cells.append(current.trimmingCharacters(in: .whitespaces))
        return cells
    }

    /// The columns' alignment when this is a table's |---|:-:|--:| line, else nil.
    static func alignments(_ line: String) -> [MarkdownAlign]? {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.contains("|"), trimmed.contains("-"), trimmed.allSatisfy({ "|-: ".contains($0) }) else { return nil }
        var aligns: [MarkdownAlign] = []
        for cell in cells(trimmed) {
            let dashes = cell.drop(while: { $0 == ":" }).reversed().drop(while: { $0 == ":" })
            guard !dashes.isEmpty, dashes.allSatisfy({ $0 == "-" }) else { return nil }
            aligns.append(cell.hasPrefix(":") ? (cell.hasSuffix(":") ? .center : .leading) : (cell.hasSuffix(":") ? .trailing : .leading))
        }
        return aligns
    }

    /// The item with `indent` as how deep it is nested (0 for the top level), however many spaces each step is written with.
    private static func nested(_ item: MarkdownBlock, levels: inout [Int]) -> MarkdownBlock {
        let width: Int, depth: Int
        switch item {
        case .item(_, _, let spaces), .task(_, _, let spaces, _): width = spaces
        default: return item
        }
        while let last = levels.last, last > width { levels.removeLast() }
        if levels.last != width { levels.append(width) }
        depth = levels.count - 1
        switch item {
        case .item(let marker, let text, _): return .item(marker: marker, text: text, indent: depth)
        case .task(let checked, let text, _, let line): return .task(checked: checked, text: text, indent: depth, line: line)
        default: return item
        }
    }

    private static func headingLevel(_ line: String) -> Int? {
        let hashes = line.prefix(while: { $0 == "#" }).count
        guard (1...6).contains(hashes), line.dropFirst(hashes).first == " " else { return nil }
        return hashes
    }

    private static func listItem(_ line: String, number: Int) -> MarkdownBlock? {
        let indent = line.prefix(while: { $0 == " " || $0 == "\t" }).reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
        let body = line.trimmingCharacters(in: .whitespaces)
        var marker: String?
        var rest = ""
        if let first = body.first, "-*+".contains(first), body.dropFirst().first == " " {
            marker = "•"
            rest = String(body.dropFirst(2))
        } else {
            let digits = body.prefix(while: \.isNumber)
            if !digits.isEmpty, body.dropFirst(digits.count).hasPrefix(". ") || body.dropFirst(digits.count).hasPrefix(") ") {
                marker = "\(digits)."
                rest = String(body.dropFirst(digits.count + 2))
            }
        }
        guard let mark = marker else { return nil }
        for (box, checked) in [("[ ] ", false), ("[x] ", true), ("[X] ", true)] where rest.hasPrefix(box) {
            return .task(checked: checked, text: String(rest.dropFirst(box.count)), indent: indent, line: number)
        }
        return .item(marker: mark, text: rest, indent: indent)
    }
}

/// Ticking a checkbox in a rendered text edits its source: the `[ ]` or `[x]` on that line is flipped and nothing else changes.
nonisolated enum MarkdownChecklist {
    /// The source with the checkbox on this (1-based) line flipped; the source itself when that line has none.
    static func toggled(_ source: String, line: Int) -> String {
        let item = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/
        var lines = source.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        guard lines.indices.contains(line - 1), let found = lines[line - 1].firstMatch(of: item) else { return source }
        let flipped = found.output.2 == " " ? "x" : " "
        lines[line - 1] = found.output.1 + flipped + found.output.3 + lines[line - 1].dropFirst(found.output.0.count)
        return lines.joined(separator: "\n")
    }
}

/// A checklist item's box: an outlined square, filled green with a check once ticked.
struct ChecklistBox: View {
    var checked: Bool

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 4).strokeBorder(checked ? Theme.success : Theme.secondary, lineWidth: 1.5)
            if checked {
                RoundedRectangle(cornerRadius: 4).fill(Theme.success)
                Lucide("check", size: 11).foregroundStyle(Theme.canvas)
            }
        }
        .frame(width: 18, height: 18)
        .contentShape(Rectangle())
    }
}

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

/// A picture in Markdown as a thumbnail; tapping it opens the whole picture in a lightbox. One that will not load (behind another
/// system's sign-in, say) shows as a link to where it is.
struct MarkdownImageThumb: View {
    var alt: String
    var address: String
    /// A small thumbnail, for a row (the screenshots under a pull request or an agent).
    var small = false
    /// A tighter box than the usual one (a before and after side by side where there is little room).
    var within: CGSize?
    /// The pictures shown together with this one (a text's own, or the ones a page gathers), which the lightbox steps through.
    @Environment(\.pictureGallery) private var gallery
    @State private var open = false

    private var url: URL? { URL(string: address) }
    private var label: String { alt.isEmpty || alt == "image" ? "Picture" : alt }
    /// What the lightbox shows: the gallery this picture is in, or just the picture.
    private var shown: [GalleryPicture] {
        if let gallery, gallery.contains(where: { $0.url == address }) { return gallery }
        return [GalleryPicture(alt: alt, url: address)]
    }
    private var start: Int { shown.firstIndex { $0.url == address } ?? 0 }

    /// The picture's size as a thumbnail: its own proportions, no taller than 180 (64 for a small one) and no wider than 280 (240), and never
    /// larger than the picture itself.
    static func fit(_ size: CGSize, small: Bool, within: CGSize? = nil) -> CGSize {
        guard size.width > 0, size.height > 0 else { return CGSize(width: 120, height: 80) }
        let box = within ?? CGSize(width: small ? 240 : 280, height: small ? 64 : 180)
        let scale = min(1, box.height / size.height, box.width / size.width)
        return CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
    }

    var body: some View {
        if url != nil {
            Button {
                #if os(macOS)
                Shared.router.lightbox = LightboxRequest(pictures: shown, start: start)
                #else
                open = true
                #endif
            } label: {
                RemotePicture(address: address) { phase in
                    switch phase {
                    case .loaded(let image, let size):
                        // As wide as the picture is at its height, so the border hugs it with no empty room beside a tall one.
                        let fit = Self.fit(size, small: small, within: within)
                        image.resizable()
                            .frame(width: fit.width, height: fit.height)
                            .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
                            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
                    case .failed:
                        Label(alt.isEmpty ? address : alt, icon: "external-link").font(Theme.body).foregroundStyle(Theme.accent).lineLimit(1)
                    case .loading:
                        ProgressView().controlSize(.small).frame(width: small ? 96 : 120, height: small ? 64 : 80)
                    }
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(label), show larger")
            .accessibilityAddTraits(.isImage)
            #if !os(macOS)
            .fullScreenCover(isPresented: $open) { ImageLightbox(pictures: shown, start: start) }
            #endif
        }
    }
}

/// A picture to show in the lightbox, with the pictures it is shown together with.
nonisolated struct GalleryPicture: Hashable, Sendable {
    var alt: String
    var url: String

    var title: String { alt.isEmpty || alt == "image" ? "Picture" : alt }
    /// What the lightbox writes under it; empty when it has none.
    var caption: String { CaptionedPicture(url: url, alt: alt).caption }
}

/// A lightbox to show over the Mac's main window: the pictures and the one to start at.
struct LightboxRequest: Identifiable {
    let id = UUID()
    var pictures: [GalleryPicture]
    var start: Int
}

#if os(macOS)
/// The lightbox on the Mac: over the whole window, not a sheet (a sheet keeps to a size of its own and cannot be as large as the window).
struct LightboxOverlay: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        if let request = router.lightbox {
            ImageLightbox(pictures: request.pictures, start: request.start, close: { router.lightbox = nil })
                .id(request.id)
                .transition(.opacity)
        }
    }
}
#endif

private struct PictureGalleryKey: EnvironmentKey {
    static let defaultValue: [GalleryPicture]? = nil
}

extension EnvironmentValues {
    /// The pictures a lightbox steps through. A page that gathers pictures from several texts (a task's screenshots) sets it; without it a
    /// text's own pictures are the gallery.
    var pictureGallery: [GalleryPicture]? {
        get { self[PictureGalleryKey.self] }
        set { self[PictureGalleryKey.self] = newValue }
    }
}

/// The whole picture over everything else; pinch to zoom, drag a zoomed one to move around it, tap outside it or Close to go back. With more than one picture, the arrows, the
/// left and right keys or a swipe go to the one before or after. A picture's caption is written under it.
struct ImageLightbox: View {
    var pictures: [GalleryPicture]
    /// What closes it when it is not a sheet or a full-screen cover (the Mac's overlay); without it the presentation is dismissed.
    var close: (() -> Void)?
    @State private var index: Int
    @Environment(\.dismiss) private var dismiss
    @State private var scale: CGFloat = 1
    @State private var offset: CGSize = .zero
    @GestureState private var touch = Touch()
    /// The picture's size before zooming, and the room it has.
    @State private var fitted: CGSize = .zero
    @State private var room: CGSize = .zero

    /// What the fingers are doing now: a pinch, or else a drag.
    private struct Touch {
        var pinch: CGFloat = 1
        var drag: CGSize = .zero
    }

    init(pictures: [GalleryPicture], start: Int = 0, close: (() -> Void)? = nil) {
        self.pictures = pictures
        self.close = close
        _index = State(initialValue: min(max(start, 0), max(pictures.count - 1, 0)))
    }

    private var current: GalleryPicture { pictures[index] }

    private func leave() { if let close { close() } else { dismiss() } }

    private func step(_ delta: Int) {
        let next = min(max(index + delta, 0), pictures.count - 1)
        guard next != index else { return }
        index = next
        scale = 1
        offset = .zero
    }

    /// How far a zoomed picture can be moved: until its edge meets the edge of its room, and not at all along a side that still fits.
    static func pan(_ offset: CGSize, scale: CGFloat, picture: CGSize, room: CGSize) -> CGSize {
        let x = max(0, (picture.width * scale - room.width) / 2), y = max(0, (picture.height * scale - room.height) / 2)
        return CGSize(width: min(max(offset.width, -x), x), height: min(max(offset.height, -y), y))
    }

    private var zoom: CGFloat { max(1, scale * touch.pinch) }

    /// Where the picture is at `zoom` after `drag`; what was in the middle stays there while zooming.
    private func position(zoom: CGFloat, drag: CGSize) -> CGSize {
        let grown = zoom / scale
        return Self.pan(CGSize(width: offset.width * grown + drag.width, height: offset.height * grown + drag.height), scale: zoom, picture: fitted, room: room)
    }

    /// Pinch zooms. A drag moves around a zoomed picture, and otherwise goes to the next or previous one. A pinch's own movement
    /// is not a drag.
    private var zoomAndPan: some Gesture {
        MagnifyGesture().simultaneously(with: DragGesture())
            .updating($touch) { value, touch, _ in
                if let pinch = value.first {
                    touch = Touch(pinch: pinch.magnification)
                } else if scale > 1, let drag = value.second {
                    touch = Touch(drag: drag.translation)
                }
            }
            .onEnded { value in
                if let pinch = value.first {
                    let next = max(1, scale * pinch.magnification)
                    offset = position(zoom: next, drag: .zero)
                    scale = next
                } else if let drag = value.second?.translation {
                    if scale > 1 {
                        offset = position(zoom: scale, drag: drag)
                    } else if abs(drag.width) >= 30, abs(drag.width) > abs(drag.height) {
                        step(drag.width < 0 ? 1 : -1)
                    }
                }
            }
    }

    var body: some View {
        ZStack {
            Color.black.opacity(0.92).ignoresSafeArea().onTapGesture { leave() }
            VStack(spacing: 0) {
                RemotePicture(address: current.url) { phase in
                    switch phase {
                    case .loaded(let image, _):
                        image.resizable().scaledToFit()
                            .onGeometryChange(for: CGSize.self, of: \.size) { fitted = $0 }
                            .scaleEffect(zoom)
                            .offset(position(zoom: zoom, drag: touch.drag))
                            .padding(16)
                    case .failed: Text("This picture could not be loaded").foregroundStyle(.white)
                    case .loading: ProgressView().tint(.white)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .onGeometryChange(for: CGSize.self, of: \.size) { room = $0 }
                .simultaneousGesture(zoomAndPan)
                if !current.caption.isEmpty {
                    Text(current.caption).font(Theme.body).foregroundStyle(.white).multilineTextAlignment(.center).lineLimit(4)
                        .padding(.horizontal, 10).padding(.vertical, 6)
                        // A zoomed picture passes under the words, which stay readable.
                        .background(Color.black.opacity(0.7), in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
                        .padding([.horizontal, .bottom], 12)
                }
            }
            if pictures.count > 1 {
                HStack {
                    arrow("chevron-left", label: "Previous picture", delta: -1, key: .leftArrow)
                    Spacer()
                    arrow("chevron-right", label: "Next picture", delta: 1, key: .rightArrow)
                }
                .padding(.horizontal, 6)
            }
            VStack {
                HStack {
                    if pictures.count > 1 {
                        Text("\(index + 1) of \(pictures.count)").font(Theme.small).padding(10).accessibilityLabel("Picture \(index + 1) of \(pictures.count)")
                    }
                    Spacer()
                    if let url = URL(string: current.url) {
                        Link(destination: url) { Lucide("external-link", size: 16).padding(10) }.accessibilityLabel("Open the original")
                    }
                    Button { leave() } label: { Lucide("x", size: 16).padding(10) }.buttonStyle(.plain).accessibilityLabel("Close")
                        .keyboardShortcut(.cancelAction)
                }
                .foregroundStyle(.white)
                Spacer()
            }
            .padding(6)
        }
        #if os(macOS)
        // On the Mac it covers the whole window (see `LightboxOverlay`), so the picture is as large as the window allows. A size set here
        // only matters where it is drawn on its own (the snapshot tests).
        .frame(minWidth: 320, minHeight: 240)
        #endif
        .accessibilityElement(children: .contain)
        .accessibilityLabel(current.title)
    }

    private func arrow(_ icon: String, label: String, delta: Int, key: KeyEquivalent) -> some View {
        let enabled = index + delta >= 0 && index + delta < pictures.count
        return Button { step(delta) } label: {
            Lucide(icon, size: 20).foregroundStyle(.white).padding(12).background(Color.white.opacity(0.2), in: Circle())
        }
        .buttonStyle(.plain)
        .opacity(enabled ? 1 : 0.3)
        .disabled(!enabled)
        .keyboardShortcut(key, modifiers: [])
        .accessibilityLabel(label)
    }
}

/// A fenced block in monospace, with its language at the top right beside a button that copies the code.
private struct CodeBlock: View {
    var text: String
    var language: String
    @State private var copied = false

    var body: some View {
        Text(text).font(BrandFont.sized(11, .caption, design: .monospaced)).foregroundStyle(Theme.primary)
            .padding(8).padding(.trailing, language.isEmpty ? 22 : 0).frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
            .overlay(alignment: .topTrailing) {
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
                .padding(2)
            }
    }
}

/// What a Markdown field shows when its eye is on: the text as it will read, or "Nothing written yet." One preview for every editor (a
/// description, a comment, a note, a new task), so a change to how Markdown looks is made once, in `MarkdownView`. It scrolls; the screen
/// that uses it pads it.
struct MarkdownPreview: View {
    var source: String
    var onToggle: ((Int) -> Void)?
    var taskChips = true

    var body: some View {
        ScrollView {
            if source.isBlank {
                Text("Nothing written yet.").font(Theme.small).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity, alignment: .leading)
            } else {
                MarkdownView(source: source, onToggle: onToggle, taskChips: taskChips).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

/// Markdown from another system, shown formatted in the app's type.
struct MarkdownView: View {
    var source: String
    /// With this, a checklist item's box can be ticked: it is given the item's line of the source.
    var onToggle: ((Int) -> Void)?
    /// A pasted link to one of pm's own tasks, clients or projects (`https://pm.example.com/tasks/51`) or to an issue at its source that
    /// pm holds (GitHub, Linear, ClickUp, Jira) alone on its line shows as a chip; a pm link in a line of text opens it in the app.
    /// Links to anything that cannot be read stay as they were written.
    var taskChips = true
    /// A chat's answer (Mac): every link to something in pm is a chip where it stands, and code, tables, alerts and rules are part of
    /// the text too, so one selection runs through all of it but its pictures.
    var flowing = false
    @Environment(\.onOpenLink) private var onOpenLink

    @State private var loader = TaskChipLoader()
    /// A page that gathers pictures from several texts has set the gallery already; else this text's own pictures are it.
    @Environment(\.pictureGallery) private var outerGallery

    var body: some View {
        let blocks = MarkdownParser.blocks(source)
        let own = blocks.compactMap { block -> GalleryPicture? in
            if case .image(let alt, let url) = block { GalleryPicture(alt: alt, url: url) } else { nil }
        }
        VStack(alignment: .leading, spacing: 8) {
            #if os(macOS)
            // One text view for each stretch of text, so a selection runs through paragraphs and list items.
            ForEach(Array(segments(blocks).enumerated()), id: \.offset) { _, segment in
                switch segment {
                case .text(let pieces):
                    SelectableMarkdown(pieces: pieces, chips: flowing && taskChips ? chipInfos : nil, onToggle: onToggle)
                        .padding(.top, pieces.first.map { if case .heading = $0 { 4 } else { 0 } } ?? 0)
                case .block(let block):
                    view(for: block).textSelection(.enabled)
                }
            }
            #else
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                // Text can be selected, but not around a checkbox: a selectable container takes the tap that would tick it.
                if case .task = block { view(for: block) } else { view(for: block).textSelection(.enabled) }
            }
            #endif
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .environment(\.pictureGallery, outerGallery ?? own)
        .environment(\.openURL, OpenURLAction { url in
            if let onOpenLink, !onOpenLink(url) { return .discarded }
            // The app's own links, and links to pm's web pages (a client, a task, a note), open here and not in a browser.
            if taskChips, url.scheme == AppLink.scheme {
                Shared.router.handle(url)
                return .handled
            }
            return Shared.router.openWebLink(url) ? .handled : .systemAction
        })
        .task(id: taskChips) { if taskChips { await loader.loadWebURL() } }
        .task(id: taskTargets) { if taskChips { await loader.load(taskTargets) } }
    }

    #if os(macOS)
    private enum Segment {
        case text([SelectableMarkdown.Piece])
        case block(MarkdownBlock)
    }

    /// The blocks, with those that are only text gathered into runs. Chips, code, tables, alerts, pictures and rules are views of their own.
    private func segments(_ blocks: [MarkdownBlock]) -> [Segment] {
        var segments: [Segment] = []
        for block in blocks {
            guard let piece = piece(for: block) else {
                segments.append(.block(block))
                continue
            }
            if case .text(let pieces) = segments.last {
                segments[segments.count - 1] = .text(pieces + [piece])
            } else {
                segments.append(.text([piece]))
            }
        }
        return segments
    }

    private func piece(for block: MarkdownBlock) -> SelectableMarkdown.Piece? {
        switch block {
        case .heading(let level, let text): .heading(level: level, text: inline(text))
        case .paragraph(let text): chips(in: text) == nil ? .paragraph(inline(text)) : nil
        case .item(let marker, let text, let indent): chips(in: text) == nil ? .item(marker: marker, text: inline(text), indent: indent) : nil
        case .task(let checked, let text, let indent, let line): .task(checked: checked, text: inline(text), indent: indent, line: line, label: text)
        case .quote(let text): .quote(inline(text))
        case .alert(let kind, let text): flowing ? .alert(kind: kind, text: inline(text)) : nil
        case .code(let text, let language): flowing ? .code(text, language: language) : nil
        case .table(let header, let aligns, let rows): flowing ? .table(header: header.map { inline($0) }, aligns: aligns, rows: rows.map { $0.map { inline($0) } }) : nil
        case .rule: flowing ? .rule : nil
        case .image: nil
        }
    }

    /// What each rewritten link's chip shows, by the address it now has.
    private var chipInfos: [String: TaskChipInfo] {
        var chips: [String: TaskChipInfo] = [:]
        for (target, info) in loader.tasks {
            switch target {
            case .task(let id): chips["\(AppLink.scheme)://task/\(id)"] = info
            case .client(let slug): chips["\(AppLink.scheme)://client/\(slug)"] = info
            case .project: if let route = info.route { chips["\(AppLink.scheme)://project/\(route)"] = info }
            case .source(let address): chips[address] = info
            case .note: break
            }
        }
        return chips
    }
    #endif

    /// Every task the text links to (once the web app's address is known), so they are read together as the text changes.
    private var taskTargets: [TaskLink.Target] {
        guard taskChips, let web = loader.webURLs else { return [] }
        return TaskLink.links(in: source, webURLs: web).map(\.target).filter { if case .note = $0 { false } else { true } }
    }

    /// A line made only of links to tasks the server can read: the tasks, to show as chips. Anything else is text.
    private func chips(in text: String) -> [TaskLink.Target]? {
        guard taskChips, !inFlow, let web = loader.webURLs, let targets = TaskLink.onlyTasks(in: text, webURLs: web),
              targets.allSatisfy({ !loader.missing.contains($0) }) else { return nil }
        return targets
    }

    private var inFlow: Bool {
        #if os(macOS)
        flowing
        #else
        false
        #endif
    }

    private func chipRow(_ targets: [TaskLink.Target]) -> some View {
        FlowLayout(spacing: 6) { ForEach(Array(targets.enumerated()), id: \.offset) { _, target in TaskChip(info: loader.tasks[target], target: target) } }
    }

    @ViewBuilder
    private func view(for block: MarkdownBlock) -> some View {
        switch block {
        case .heading(let level, let text):
            Text(inline(text)).font(level == 1 ? Theme.heading : BrandFont.sized(level == 2 ? 14 : 13, weight: .semibold)).padding(.top, 4)
        case .paragraph(let text):
            if let targets = chips(in: text) { chipRow(targets) } else {
                Text(inline(text)).font(Theme.body).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
            }
        case .item(let marker, let text, let indent):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(marker).font(Theme.body).foregroundStyle(Theme.secondary).frame(minWidth: 16, alignment: .trailing)
                if let targets = chips(in: text) { chipRow(targets) } else {
                    Text(inline(text)).font(Theme.body).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.leading, CGFloat(indent) * 28)
        case .task(let checked, let text, let indent, let line):
            HStack(alignment: .top, spacing: 6) {
                if let onToggle {
                    Button { onToggle(line) } label: { ChecklistBox(checked: checked).frame(width: 28, height: 22) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(text)
                        .accessibilityValue(checked ? "Ticked" : "Not ticked")
                        .accessibilityAddTraits(.isToggle)
                        .help(checked ? "Untick" : "Tick")
                } else {
                    ChecklistBox(checked: checked).frame(width: 22, height: 22)
                }
                Text(inline(text)).font(Theme.body).foregroundStyle(checked ? Theme.secondary : Theme.primary).fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
                    .textSelection(.enabled)
            }
            .padding(.leading, CGFloat(indent) * 28)
        case .quote(let text):
            HStack(spacing: 8) {
                Rectangle().fill(Theme.divider).frame(width: 2)
                Text(inline(text)).font(Theme.body).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .fixedSize(horizontal: false, vertical: true)
        case .alert(let kind, let text):
            alert(kind, text)
        case .code(let text, let language):
            CodeBlock(text: text, language: language)
        case .table(let header, let aligns, let rows):
            table(header: header, aligns: aligns, rows: rows)
        case .image(let alt, let url):
            MarkdownImageThumb(alt: alt, address: url)
        case .rule:
            Hairline()
        }
    }

    /// GitHub's alert: a colored edge, its kind as a title with an icon (color is never the only sign), then its text.
    private func alert(_ kind: String, _ text: String) -> some View {
        let look = MarkdownAlert(kind)
        return HStack(spacing: 0) {
            Rectangle().fill(look.color).frame(width: 3)
            VStack(alignment: .leading, spacing: 4) {
                Label(look.title, icon: look.icon).font(Theme.small.weight(.semibold)).foregroundStyle(look.color)
                if !text.isEmpty { Text(inline(text)).font(Theme.body).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true) }
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        // The edge is a Rectangle, which would take all the height it is offered.
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.raised)
        .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
        .accessibilityElement(children: .combine)
    }

    /// A pipe table as a grid in a rounded box: a quiet header, hairlines between rows, columns aligned as written. Its cells share the width and
    /// wrap (a sideways scroll would not: a text's height is measured at its unwrapped width there).
    private func table(header: [String], aligns: [MarkdownAlign], rows: [[String]]) -> some View {
        func cell(_ text: String, _ column: Int, head: Bool) -> some View {
            let align = aligns.indices.contains(column) ? aligns[column] : .leading
            return Text(inline(text))
                .font(head ? Theme.small.weight(.medium) : Theme.body)
                .foregroundStyle(head ? Theme.secondary : Theme.primary)
                .multilineTextAlignment(align == .trailing ? .trailing : align == .center ? .center : .leading)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 10).padding(.vertical, 6)
                .frame(minWidth: 56, maxWidth: .infinity, alignment: align == .trailing ? .topTrailing : align == .center ? .top : .topLeading)
        }
        return Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
            GridRow { ForEach(Array(header.enumerated()), id: \.offset) { column, text in cell(text, column, head: true) } }
                .background(Theme.raised)
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                Hairline()
                GridRow { ForEach(Array(row.enumerated()), id: \.offset) { column, text in cell(text, column, head: false) } }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .clipShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider))
    }

    private func inline(_ text: String) -> AttributedString {
        let text = taskChips && loader.webURLs != nil ? TaskLink.opening(in: text, webURLs: loader.webURLs ?? [], infos: loader.tasks, except: loader.missing, titlingSources: inFlow) : text
        // Only a text with a line break in it keeps its whitespace.
        return (try? AttributedString(markdown: text, options: .init(interpretedSyntax: text.contains("\n") ? .inlineOnlyPreservingWhitespace : .inlineOnly))) ?? AttributedString(text)
    }
}
