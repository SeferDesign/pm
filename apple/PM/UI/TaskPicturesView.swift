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

/// The screenshots on a task: the ones an agent sent in its thread (when no pull request was asked for) and the ones in the description of
/// its pull request, which GitHub signs for a few minutes, so they are read when the task opens. Shows nothing until there is one.
struct TaskPicturesSection: View {
    var loader: TaskPicturesLoader

    /// Whether there is anything to draw, so the page leaves the section out (and its spacing) when there is not.
    static func hasContent(_ loader: TaskPicturesLoader) -> Bool {
        loader.failure != nil || !(loader.found?.pictures.isEmpty ?? true)
    }

    var body: some View {
        if let failure = loader.failure {
            Text("Could not load screenshots: \(failure)").font(Theme.small).foregroundStyle(Theme.secondary).textSelection(.enabled)
        } else if let found = loader.found, !found.pictures.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Divider().overlay(Theme.divider)
                Text("Screenshots").font(Theme.heading)
                ForEach(found.groups) { group in
                    VStack(alignment: .leading, spacing: 4) {
                        if let link = group.link.flatMap(URL.init(string:)), group.from == "pull_request" {
                            Link(destination: link) { Label(group.caption, icon: "images") }.foregroundStyle(Theme.accent)
                        } else {
                            Label(group.caption, icon: "images").foregroundStyle(Theme.secondary)
                        }
                        // Side by side, as many as fit the width, then the next row (not one under another).
                        FlowLayout(spacing: 8) {
                            ForEach(group.pictures, id: \.url) { picture in MarkdownImageThumb(alt: picture.alt ?? "Screenshot", address: picture.url) }
                        }
                    }
                    .font(Theme.small)
                }
                if let problem = found.problem {
                    Text("Could not read a pull request's pictures: \(problem)").font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
            // One gallery for all of them, whichever place they came from.
            .environment(\.pictureGallery, found.pictures.map { GalleryPicture(alt: $0.alt ?? "", url: $0.url) })
            .accessibilityElement(children: .contain)
        }
    }
}
