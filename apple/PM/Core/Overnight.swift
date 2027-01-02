import Foundation

/// The Tonight queue: agent work that runs overnight (the API's overnight.js). The web app's `lib/overnight.js` says the same.
nonisolated struct OvernightRun: Decodable, Sendable, Identifiable {
    var id: Int
    var taskId: Int
    /// "coding", "research" or "design".
    var action: String
    /// "queued", "running", "ready", "failed" or "closed".
    var status: String
    /// The task lives at another source, which is not written to until you say so.
    var held: Bool
    var error: String?
    var report: Report?
    /// With `GET /overnight`.
    var task: PMTask?

    nonisolated struct Report: Decodable, Sendable {
        var text: String?
        var images: [Picture]?
        var threadId: String?
        var link: String?
        /// A pull request that was opened although the work is held.
        var pushed: String?
        /// The pull request the task already had open when a held run started: the held work goes to it.
        var pr: String?
        /// "summary" or "screenshots".
        var missing: String?
        var asks: Bool?
        var posted: Posted?
    }

    nonisolated struct Picture: Decodable, Hashable, Sendable {
        var url: String
        var alt: String?
    }

    /// The comment's address, or true where the source gave none.
    nonisolated struct Posted: Decodable, Sendable {
        init(from decoder: Decoder) throws {}
    }

    var line: String {
        switch status {
        case "queued": "Queued for tonight"
        case "running": "Running overnight"
        case "failed": "Overnight run failed"
        default: report?.asks == true ? "Agent asked" : "Ready to review"
        }
    }

    /// What a finished run is missing or did that it should not have.
    var warnings: [String] {
        [
            report?.pushed != nil ? "A pull request was opened anyway." : nil,
            report?.missing == "summary" ? "No review summary." : nil,
            report?.missing == "screenshots" ? "No screenshots of the screens it changed." : nil
        ].compactMap(\.self)
    }

    var offersPullRequest: Bool { status == "ready" && action == "coding" && held && report?.threadId != nil && report?.pushed == nil }

    var pullRequestTitle: String { report?.pr == nil ? "Open pull request" : "Push to pull request" }

    func offersComment(source: String) -> Bool {
        status == "ready" && action != "coding" && held && report?.text?.isEmpty == false && report?.posted == nil && ["github", "clickup", "linear"].contains(source)
    }

    var pictures: [CaptionedPicture] { (report?.images ?? []).map { CaptionedPicture(url: $0.url, alt: $0.alt ?? "") } }
}

nonisolated struct OvernightRuns: Decodable, Sendable {
    var runs: [OvernightRun]
}

nonisolated struct OvernightBody: Encodable, Sendable {
    var taskId: Int
    var action: String
    var note: String?
    var zone: String
    var repo: String?
}

extension AppSession {
    var queuedTonight: [OvernightRun] { overnight.filter { $0.status == "queued" || $0.status == "running" } }

    func overnightRun(task: Int) -> OvernightRun? { overnight.first { $0.taskId == task } }

    /// Read with the overview; an older server has no queue, which reads as an empty one.
    func loadOvernight() async {
        if let found: OvernightRuns = try? await get("/overnight") { overnight = found.runs }
    }

    /// "Run tonight".
    func queueOvernight(_ body: OvernightBody) async -> Bool {
        do {
            let run: OvernightRun = try await client().send("POST", "/overnight", body: body)
            show(.success, run.status == "queued" ? "Queued for tonight" : "Starting now")
            didChangeData()
            await loadOvernight()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }

    /// Start now, Cancel, Dismiss, Open pull request, Post comment.
    @discardableResult func overnightCall(_ run: OvernightRun, _ method: String = "POST", _ path: String = "", done: String? = nil) async -> Bool {
        do {
            let _: APIClient.Empty = try await client().send(method, "/overnight/\(run.id)\(path)")
            if let done { show(.success, done) }
            didChangeData()
            await loadOvernight()
            return true
        } catch {
            show(.failure, error.localizedDescription)
            return false
        }
    }
}
