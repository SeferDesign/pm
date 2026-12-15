import Foundation

/// A screenshot on a task: one an agent sent in its thread, or one in the description of its pull request. What
/// GET /tasks/:id/pictures says.
nonisolated struct TaskPicture: Decodable, Hashable, Sendable {
    var url: String
    var alt: String?
    /// "thread" or "pull_request".
    var from: String
    /// The thread's or the pull request's address.
    var link: String?

    /// The picture as a line of Markdown, which the Markdown view draws as a thumbnail.
    var markdown: String {
        let label = (alt ?? "").replacingOccurrences(of: "[", with: "(").replacingOccurrences(of: "]", with: ")")
        return "![\(label.isEmpty ? "Screenshot" : label)](\(url.replacingOccurrences(of: ")", with: "%29").replacingOccurrences(of: " ", with: "%20")))"
    }
}

/// GET /tasks/:id/pictures: the screenshots, and why a pull request's could not be read.
nonisolated struct TaskPictures: Decodable, Sendable {
    var pictures: [TaskPicture]
    var problem: String?

    /// The pictures from one place: `from` is "pull_request" or "thread", `link` that pull request's or thread's address.
    func from(_ from: String, link: String?) -> [TaskPicture] { pictures.filter { $0.from == from && $0.link == link } }
}
