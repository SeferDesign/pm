import SwiftUI
import SeferUI
import SeferBrand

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
            Theme.scrim.opacity(0.92).ignoresSafeArea().onTapGesture { leave() }
            VStack(spacing: 0) {
                RemotePicture(address: current.url) { phase in
                    switch phase {
                    case .loaded(let image, _):
                        image.resizable().scaledToFit()
                            .onGeometryChange(for: CGSize.self, of: \.size) { fitted = $0 }
                            .scaleEffect(zoom)
                            .offset(position(zoom: zoom, drag: touch.drag))
                            .padding(16)
                    case .failed: Text("This picture could not be loaded").foregroundStyle(Theme.onScrim)
                    case .loading: ProgressView().tint(Theme.onScrim)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .onGeometryChange(for: CGSize.self, of: \.size) { room = $0 }
                .simultaneousGesture(zoomAndPan)
                if !current.caption.isEmpty {
                    Text(current.caption).font(Theme.body).foregroundStyle(Theme.onScrim).multilineTextAlignment(.center).lineLimit(4)
                        .padding(.horizontal, 10).padding(.vertical, 6)
                        // A zoomed picture passes under the words, which stay readable.
                        .background(Theme.scrim.opacity(0.7), in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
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
                .foregroundStyle(Theme.onScrim)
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
            Lucide(icon, size: 20).foregroundStyle(Theme.onScrim).padding(12).background(Theme.onScrim.opacity(0.2), in: Circle())
        }
        .buttonStyle(.plain)
        .opacity(enabled ? 1 : 0.3)
        .disabled(!enabled)
        .keyboardShortcut(key, modifiers: [])
        .accessibilityLabel(label)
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

/// Markdown from another system, shown formatted in the app's type: the brand package's `MarkdownText`, with what only pm knows
/// (its links, its chips and its pictures).
struct MarkdownView: View {
    var source: String
    /// With this, a checklist item's box can be ticked: it is given the item's line of the source.
    var onToggle: ((Int) -> Void)?
    /// A pasted link to one of pm's own tasks, clients or projects (`https://pm.example.com/tasks/51`) or to an issue at its source that
    /// pm holds (GitHub, Linear, ClickUp, Jira) alone on its line shows as a chip; a pm link in a line of text opens it in the app.
    /// Links to anything that cannot be read stay as they were written.
    var taskChips = true
    /// Every line break shows (a comment, where Return means a new line); else lines run on, as Markdown has it.
    var breaks = false
    /// A chat's answer (Mac): every link to something in pm is a chip where it stands, and code, tables, alerts and rules are part of
    /// the text too, so one selection runs through all of it but its pictures.
    var flowing = false
    @Environment(\.onOpenLink) private var onOpenLink

    @State private var loader = TaskChipLoader()
    /// A page that gathers pictures from several texts has set the gallery already; else this text's own pictures are it.
    @Environment(\.pictureGallery) private var outerGallery

    var body: some View {
        let own = MarkdownParser.blocks(source, breaks: breaks).compactMap { block -> GalleryPicture? in
            if case .image(let alt, let url) = block { GalleryPicture(alt: alt, url: url) } else { nil }
        }
        text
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

    private var text: MarkdownText {
        let text = MarkdownText(source: source, onToggle: onToggle, flowing: flowing, breaks: breaks, rewrite: opening, line: chipLine) { alt, url in
            AnyView(MarkdownImageThumb(alt: alt, address: url))
        }
        #if os(macOS)
        return text.chips(flowing && taskChips ? .pm(loader.tasks) : nil)
        #else
        return text
        #endif
    }

    /// Every task the text links to (once the web app's address is known), so they are read together as the text changes.
    private var taskTargets: [TaskLink.Target] {
        guard taskChips, let web = loader.webURLs else { return [] }
        return TaskLink.links(in: source, webURLs: web).map(\.target).filter { if case .note = $0 { false } else { true } }
    }

    /// A line made only of links to tasks the server can read, as chips. Anything else is text.
    private func chipLine(_ text: String) -> AnyView? {
        guard taskChips, !inFlow, let web = loader.webURLs, let targets = TaskLink.onlyTasks(in: text, webURLs: web),
              targets.allSatisfy({ !loader.missing.contains($0) }) else { return nil }
        return AnyView(FlowLayout(spacing: 6) { ForEach(Array(targets.enumerated()), id: \.offset) { _, target in TaskChip(info: loader.tasks[target], target: target) } })
    }

    /// Points a text's links to things in pm at the app.
    private func opening(_ text: String) -> String {
        taskChips && loader.webURLs != nil ? TaskLink.opening(in: text, webURLs: loader.webURLs ?? [], infos: loader.tasks, except: loader.missing, titlingSources: inFlow) : text
    }

    private var inFlow: Bool {
        #if os(macOS)
        flowing
        #else
        false
        #endif
    }
}
