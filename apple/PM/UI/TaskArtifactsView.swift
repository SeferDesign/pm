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
        if let problem = loader.found?.problem { return "Could not read a pull request's artifacts: \(problem)" }
        return nil
    }

    var body: some View {
        if let text = Self.text(loader) { Text(text).font(Theme.small).foregroundStyle(Theme.secondary).textSelection(.enabled) }
    }
}

/// Everything a task's work left to look at, in one place (SDC-287): the screenshots as thumbnails (one gallery to step through), then the
/// links to other sites as cards. Nothing at all for a task without any.
struct TaskArtifactsSection: View {
    var loader: TaskArtifactsLoader

    var body: some View {
        let images = loader.found?.images ?? []
        let links = loader.found?.links ?? []
        if !images.isEmpty || !links.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("Artifacts").font(Theme.heading)
                if !images.isEmpty {
                    FlowLayout(spacing: 8) {
                        ForEach(images, id: \.url) { picture in MarkdownImageThumb(alt: picture.alt ?? "Screenshot", address: picture.url) }
                    }
                    .environment(\.pictureGallery, images.map { GalleryPicture(alt: $0.alt ?? "", url: $0.url) })
                    .accessibilityElement(children: .contain)
                }
                if !links.isEmpty {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 230, maximum: 380), spacing: 12, alignment: .top)], alignment: .leading, spacing: 12) {
                        ForEach(links, id: \.url) { link in LinkCard(link: link) }
                    }
                }
            }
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
                .background(Theme.canvas, in: RoundedRectangle(cornerRadius: 10))
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.divider))
                .contentShape(RoundedRectangle(cornerRadius: 10))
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
