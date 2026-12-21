import Foundation

/// Something a task's work left to look at (SDC-287): a screenshot, or a link to another site. What GET /tasks/:id/artifacts says.
nonisolated struct TaskArtifact: Decodable, Hashable, Sendable {
    /// "image" or "link".
    var kind: String
    var url: String
    /// A screenshot's description.
    var alt: String?
    /// A link's own words, when the agent gave some.
    var title: String?
    /// "thread" or "pull_request".
    var from: String
    /// The thread's or the pull request's address.
    var link: String?

    var isImage: Bool { kind == "image" }
}

/// GET /tasks/:id/artifacts: the screenshots and links, and why a pull request's could not be read.
nonisolated struct TaskArtifacts: Decodable, Sendable {
    var artifacts: [TaskArtifact]
    var problem: String?

    var images: [TaskArtifact] { artifacts.filter(\.isImage) }
    var links: [TaskArtifact] { artifacts.filter { !$0.isImage } }

    /// The screenshots from one place: `from` is "pull_request" or "thread", `link` that pull request's or thread's address.
    func pictures(from: String, link: String?) -> [TaskArtifact] { images.filter { $0.from == from && $0.link == link } }
}

/// What GET /link-preview?url= says: the card a page describes (its Open Graph tags). Everything but the address can be missing, and a page that
/// could not be read is an empty card (`unavailable`).
nonisolated struct LinkPreview: Decodable, Hashable, Sendable {
    var url: String
    var title: String?
    var description: String?
    /// The address of the card's picture on its own site; pm passes it on (GET /link-images?url=).
    var image: String?
    var site: String?
    var unavailable: Bool?
}

nonisolated extension TaskArtifact {
    /// The site the link is on, without `www.`; the whole address when it cannot be read.
    var host: String { URL(string: url)?.host()?.replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression) ?? url }
}
