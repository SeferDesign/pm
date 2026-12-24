import SwiftUI
import SeferUI
import SeferBrand

/// What loads a task's artifacts and keeps them. The page owns this (and runs `load()` from a view that is always there), not the section:
/// a section that draws nothing until it has artifacts is an empty view, and SwiftUI never starts a `.task` on an empty view in a stack.
@MainActor @Observable
final class TaskArtifactsLoader {
    var found: TaskArtifacts?
    /// Why they could not be read (the request failed or its answer was not understood): said, not hidden, so a missing section is explained.
    var failure: String?

    func load(_ taskId: Int, session: AppSession) async {
        found = nil
        failure = nil
        do {
            found = try await session.get("/tasks/\(taskId)/artifacts") as TaskArtifacts
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch {
            failure = "\(error)"
        }
    }
}

/// Small thumbnails of the screenshots from one pull request (`link` is its address), as the Wrap up screen lists them. Nothing when there are none.
struct TaskPictureStrip: View {
    var loader: TaskArtifactsLoader
    var from: String
    var link: String?

    var body: some View {
        let pictures = loader.found?.pictures(from: from, link: link) ?? []
        if !pictures.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(pictures, id: \.url) { picture in MarkdownImageThumb(alt: picture.alt ?? "Screenshot", address: picture.url, small: true) }
            }
            // One gallery for the row's pictures, which the lightbox steps through.
            .environment(\.pictureGallery, pictures.map { GalleryPicture(alt: $0.alt ?? "", url: $0.url) })
            .accessibilityElement(children: .contain)
        }
    }
}

/// Why the artifacts could not be read (the request failed, or a pull request's description could not be), said where a missing one would be.
struct TaskArtifactsNote: View {
    var loader: TaskArtifactsLoader

    static func text(_ loader: TaskArtifactsLoader) -> String? {
        if let failure = loader.failure { return "Could not load artifacts: \(failure)" }
        if let problem = loader.found?.problem { return "Could not read all artifacts: \(problem)" }
        return nil
    }

    var body: some View {
        if let text = Self.text(loader) { Text(text).font(Theme.small).foregroundStyle(Theme.secondary).textSelection(.enabled) }
    }
}

/// Screenshots with their captions, a before beside its after (SDC-303). The lightbox steps through the gallery set around them.
struct CaptionedPictures: View {
    var pictures: [CaptionedPicture]
    /// A larger box for the thumbnails than the usual one.
    var box: CGSize?

    var body: some View {
        FlowLayout(spacing: 12) {
            ForEach(CaptionedPicture.paired(pictures), id: \.self) { group in
                if group.count > 1 {
                    // Side by side, smaller where there is less room, and one over the other where even that does not fit.
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .top, spacing: 8) { ForEach(group, id: \.self) { figure($0) } }
                        HStack(alignment: .top, spacing: 8) { ForEach(group, id: \.self) { figure($0, width: 144) } }
                        VStack(alignment: .leading, spacing: 8) { ForEach(group, id: \.self) { figure($0) } }
                    }
                    .padding(8)
                    .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider))
                } else if let only = group.first {
                    figure(only)
                }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private func figure(_ picture: CaptionedPicture, width: CGFloat? = nil) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            MarkdownImageThumb(alt: picture.alt.isEmpty ? "Screenshot" : picture.alt, address: picture.url, within: width.map { CGSize(width: $0, height: 180) } ?? box)
            if !picture.caption.isEmpty {
                Text(picture.caption).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(3).frame(maxWidth: width ?? box?.width ?? 240, alignment: .leading).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// The artifacts that bear on a decision (SDC-335), in Decide: screenshots, then files and links as rows, so the actions stay close. Nothing
/// at all when there are none. The web app's `DecisionArtifacts`.
struct DecisionArtifactsView: View {
    var items: [TaskArtifact]

    var body: some View {
        if !items.isEmpty {
            let images = items.filter(\.isImage)
            let rows = items.filter { !$0.isImage }
            VStack(alignment: .leading, spacing: 8) {
                Text("Artifacts").font(Theme.small).foregroundStyle(Theme.secondary)
                if !images.isEmpty { CaptionedPictures(pictures: images.map { CaptionedPicture(url: $0.url, alt: $0.alt ?? "") }) }
                if !rows.isEmpty {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 230, maximum: 420), spacing: 8, alignment: .top)], alignment: .leading, spacing: 8) {
                        ForEach(rows, id: \.url) { FileRow(file: $0) }
                    }
                }
            }
            .environment(\.pictureGallery, images.map { GalleryPicture(alt: $0.alt ?? "", url: $0.url) })
        }
    }
}

/// Everything a task's work left to look at, in one place (SDC-287), by the pull request or thread it came from (SDC-303): the screenshots with
/// their captions (one gallery to step through, a before beside its after), then the links to other sites as cards. Nothing at all for a task without any.
struct TaskArtifactsSection: View {
    var loader: TaskArtifactsLoader

    var body: some View {
        let groups = loader.found?.groups ?? []
        if !groups.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("Artifacts").font(Theme.heading)
                ForEach(groups) { group in
                    let images = group.items.filter(\.isImage)
                    let files = group.items.filter(\.isFile)
                    let links = group.items.filter { !$0.isImage && !$0.isFile }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(group.name).font(Theme.small).foregroundStyle(Theme.secondary)
                        if !images.isEmpty { CaptionedPictures(pictures: images.map { CaptionedPicture(url: $0.url, alt: $0.alt ?? "") }) }
                        if !files.isEmpty {
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 230, maximum: 380), spacing: 12, alignment: .top)], alignment: .leading, spacing: 8) {
                                ForEach(files, id: \.url) { file in FileRow(file: file) }
                            }
                        }
                        if !links.isEmpty {
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 230, maximum: 380), spacing: 12, alignment: .top)], alignment: .leading, spacing: 12) {
                                ForEach(links, id: \.url) { link in LinkCard(link: link) }
                            }
                        }
                    }
                }
            }
            .environment(\.pictureGallery, (loader.found?.images ?? []).map { GalleryPicture(alt: $0.alt ?? "", url: $0.url) })
        }
    }
}

/// A file that is not a picture (a video, a document), or a link where there is little room, as a row that opens it.
struct FileRow: View {
    var file: TaskArtifact

    private var kind: (icon: String, name: String) {
        if file.kind == "link" { return ("link-2", file.host) }
        let type = file.mimetype ?? ""
        if type.hasPrefix("video/") { return ("video", "Video") }
        if type.hasPrefix("audio/") { return ("audio-lines", "Audio") }
        if type == "application/pdf" { return ("file-text", "PDF") }
        if type.hasPrefix("text/") { return ("file-text", "Text") }
        return ("file-text", "File")
    }

    private var title: String {
        if let title = file.title, !title.isEmpty { return title }
        return file.kind == "link" ? file.url : "File"
    }

    private var detail: String {
        [kind.name, file.size.map { Int64($0).formatted(.byteCount(style: .file)) }].compactMap(\.self).joined(separator: " · ")
    }

    var body: some View {
        if let url = URL(string: file.url) {
            Link(destination: url) {
                HStack(spacing: 9) {
                    Lucide(kind.icon, size: 16).foregroundStyle(Theme.secondary).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title).font(Theme.rowTitle).foregroundStyle(Theme.primary).lineLimit(1).truncationMode(.middle)
                        Text(detail).font(Theme.tiny).foregroundStyle(Theme.secondary)
                    }
                    Spacer(minLength: 4)
                    Lucide("external-link", size: 13).foregroundStyle(Theme.secondary).accessibilityHidden(true)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(Theme.canvas, in: RoundedRectangle(cornerRadius: Theme.radius))
                .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider))
                .contentShape(RoundedRectangle(cornerRadius: Theme.radius))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(title), \(detail), opens in the browser")
        }
    }
}

/// A link as a card: the page's own picture, site, title and description (Open Graph), read through pm when the card shows.
struct LinkCard: View {
    @Environment(AppSession.self) private var session
    var link: TaskArtifact
    @State private var card: LinkPreview?
    @State private var settled = false

    private var heading: String {
        if let title = card?.title, !title.isEmpty { return title }
        if let title = link.title, !title.isEmpty { return title }
        return link.host
    }

    var body: some View {
        if let url = URL(string: link.url) {
            Link(destination: url) {
                VStack(alignment: .leading, spacing: 0) {
                    picture
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 5) {
                            Lucide("link-2", size: 12).accessibilityHidden(true)
                            Text(card?.site ?? link.host).lineLimit(1)
                        }
                        .font(Theme.tiny).foregroundStyle(Theme.secondary)
                        Text(heading).font(Theme.rowTitle).foregroundStyle(Theme.primary).lineLimit(2).multilineTextAlignment(.leading)
                        if let text = card?.description, !text.isEmpty {
                            Text(text).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(2).multilineTextAlignment(.leading)
                        } else if settled && (card?.title ?? "").isEmpty && (link.title ?? "").isEmpty {
                            Text(link.url).font(Theme.tiny).foregroundStyle(Theme.tertiary).lineLimit(1)
                        }
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .background(Theme.canvas, in: RoundedRectangle(cornerRadius: Theme.radius))
                .clipShape(RoundedRectangle(cornerRadius: Theme.radius))
                .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider))
                .contentShape(RoundedRectangle(cornerRadius: Theme.radius))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(heading), opens \(link.host)")
            .task(id: link.url) {
                settled = false
                card = try? await session.get("/link-preview", query: ["url": link.url]) as LinkPreview
                settled = true
            }
        }
    }

    @ViewBuilder private var picture: some View {
        if let image = card?.image {
            LinkPicture(address: image)
                .aspectRatio(1.91, contentMode: .fit)
                .frame(maxWidth: .infinity)
                .clipped()
                .overlay(alignment: .bottom) { Hairline() }
        } else if !settled {
            Rectangle().fill(Theme.raised).aspectRatio(1.91, contentMode: .fit).frame(maxWidth: .infinity)
        }
    }
}
