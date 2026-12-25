import Foundation

/// Something a task's work left to look at (SDC-287): a screenshot, a link to another site, or a file attached at ClickUp (SDC-315). What GET /tasks/:id/artifacts says.
nonisolated struct TaskArtifact: Decodable, Hashable, Sendable {
    /// "image", "link" or "file".
    var kind: String
    var url: String
    /// A screenshot's description.
    var alt: String?
    /// A link's own words, when the agent gave some.
    var title: String?
    /// A file's type and size in bytes.
    var mimetype: String?
    var size: Int?
    /// "thread", "pull_request" or "clickup".
    var from: String
    /// The thread's or the pull request's address.
    var link: String?
    /// Where it came from, in words: "Pull request #12", or the thread's title.
    var group: String?

    var isImage: Bool { kind == "image" }
    var isFile: Bool { kind == "file" }
}

/// GET /tasks/:id/artifacts: the screenshots, files and links, and why some could not be read.
nonisolated struct TaskArtifacts: Decodable, Sendable {
    var artifacts: [TaskArtifact]
    var problem: String?

    var images: [TaskArtifact] { artifacts.filter(\.isImage) }
    var links: [TaskArtifact] { artifacts.filter { !$0.isImage && !$0.isFile } }

    /// The artifacts that bear on a decision (SDC-335). While agents are asking, only what their threads and pull requests left (and what is
    /// attached to the task), without the screenshots the questions already show; otherwise all of the task's. The web's `decisionArtifacts`.
    func deciding(_ asking: [TaskThread]) -> [TaskArtifact] {
        guard !asking.isEmpty else { return artifacts }
        let threads = Set(asking.map { $0.link.flatMap { $0.isEmpty ? nil : $0 } })
        let pulls = Set(asking.flatMap { thread in [thread.prUrl].compactMap(\.self) + (thread.pulls ?? []).map(\.url) })
        let shown = Set(asking.flatMap { $0.question?.images?.map(\.url) ?? [] })
        return artifacts.filter { item in
            if item.isImage && shown.contains(item.url) { return false }
            if item.from == "thread" { return threads.contains(item.link) }
            if item.from == "pull_request" { return item.link.map(pulls.contains) ?? false }
            return true
        }
    }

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

/// Artifacts that came from one place.
nonisolated struct ArtifactGroup: Identifiable, Sendable {
    var id: String
    var name: String
    var items: [TaskArtifact]
}

nonisolated extension TaskArtifacts {
    /// By the pull request or thread they came from, in the order they are listed (SDC-303).
    var groups: [ArtifactGroup] {
        var found: [ArtifactGroup] = []
        for item in artifacts {
            let id = "\(item.from) \(item.link ?? "")"
            if let at = found.firstIndex(where: { $0.id == id }) { found[at].items.append(item) }
            else { found.append(ArtifactGroup(id: id, name: item.group ?? (item.from == "pull_request" ? "Pull request" : item.from == "clickup" ? "Attached in ClickUp" : "Agent thread"), items: [item])) }
        }
        return found
    }
}

/// A screenshot and what it shows. A "Before…" and the "After…" that goes with it are shown side by side (as `web/lib/pictures.js`).
nonisolated struct CaptionedPicture: Hashable, Sendable {
    var url: String
    var alt: String

    /// What to write under it: not the placeholder a pasted or generated picture gets.
    var caption: String { ["", "image", "screenshot", "picture"].contains(alt.lowercased()) ? "" : alt }

    private var side: (word: String, rest: String)? {
        let text = alt.trimmingCharacters(in: .whitespaces)
        guard let match = text.firstMatch(of: /^(?i)(before|after)\b[\s:,.\u{B7}—–-]*(.*)$/) else { return nil }
        return (match.1.lowercased(), match.2.lowercased())
    }

    /// The pictures in order, as groups of one, or of two for a before and its after (matched by the rest of their captions, else the only ones left).
    static func paired(_ pictures: [CaptionedPicture]) -> [[CaptionedPicture]] {
        var taken = Set<Int>()
        var groups: [[CaptionedPicture]] = []
        for (index, picture) in pictures.enumerated() where !taken.contains(index) {
            taken.insert(index)
            guard let side = picture.side else { groups.append([picture]); continue }
            let wanted = side.word == "before" ? "after" : "before"
            let others = pictures.indices.filter { !taken.contains($0) && pictures[$0].side?.word == wanted }
            guard let other = others.first(where: { pictures[$0].side?.rest == side.rest }) ?? (others.count == 1 ? others.first : nil) else { groups.append([picture]); continue }
            taken.insert(other)
            groups.append(side.word == "before" ? [picture, pictures[other]] : [pictures[other], picture])
        }
        return groups
    }
}
