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

/// The pictures that came from one place, in order.
nonisolated struct TaskPictureGroup: Hashable, Identifiable, Sendable {
    var from: String
    var link: String?
    var pictures: [TaskPicture]
    var id: String { "\(from)|\(link ?? "")" }

    /// "Sent by the agent in its thread", or "In the description of pull request #9".
    var caption: String {
        guard from == "pull_request" else { return "Sent by the agent in its thread" }
        let number = link?.range(of: #"/pull/(\d+)"#, options: .regularExpression).map { String(link![$0].dropFirst("/pull/".count)) }
        return "In the description of pull request" + (number.map { " #\($0)" } ?? "")
    }
}

/// GET /tasks/:id/pictures: the screenshots, and why a pull request's could not be read.
nonisolated struct TaskPictures: Decodable, Sendable {
    var pictures: [TaskPicture]
    var problem: String?

    var groups: [TaskPictureGroup] {
        var groups: [TaskPictureGroup] = []
        for picture in pictures {
            if let at = groups.firstIndex(where: { $0.from == picture.from && $0.link == picture.link }) {
                groups[at].pictures.append(picture)
            } else {
                groups.append(TaskPictureGroup(from: picture.from, link: picture.link, pictures: [picture]))
            }
        }
        return groups
    }
}
