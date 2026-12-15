import SwiftUI

/// What loads a task's screenshots and keeps them. The page owns this (and runs `load()` from a view that is always there), not the section:
/// a section that draws nothing until it has pictures is an empty view, and SwiftUI never starts a `.task` on an empty view in a stack.
@MainActor @Observable
final class TaskPicturesLoader {
    var found: TaskPictures?
    /// Why they could not be read (the request failed or its answer was not understood): said, not hidden, so a missing section is explained.
    var failure: String?

    func load(_ taskId: Int, session: AppSession) async {
        found = nil
        failure = nil
        do {
            found = try await session.get("/tasks/\(taskId)/pictures") as TaskPictures
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch {
            failure = "\(error)"
        }
    }
}

/// Small thumbnails of the screenshots from one place (`from` is "pull_request" or "thread", `link` that pull request's or thread's address):
/// the ones in a pull request's description, which GitHub signs for a few minutes so they are read when the task opens, or the ones an agent
/// sent in its thread. Nothing when there are none.
struct TaskPictureStrip: View {
    var loader: TaskPicturesLoader
    var from: String
    var link: String?

    var body: some View {
        let pictures = loader.found?.from(from, link: link) ?? []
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

/// Why the screenshots could not be read (the request failed, or a pull request's description could not be), said where a missing one would be.
struct TaskPicturesNote: View {
    var loader: TaskPicturesLoader

    static func text(_ loader: TaskPicturesLoader) -> String? {
        if let failure = loader.failure { return "Could not load screenshots: \(failure)" }
        if let problem = loader.found?.problem { return "Could not read a pull request's pictures: \(problem)" }
        return nil
    }

    var body: some View {
        if let text = Self.text(loader) { Text(text).font(Theme.small).foregroundStyle(Theme.secondary).textSelection(.enabled) }
    }
}
