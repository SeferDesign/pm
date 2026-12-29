import Foundation

/// POST /tasks/:id/reviews: without an address, the newest open pull request.
nonisolated struct ReviewAsk: Encodable, Sendable {
    var url: String?
}

/// POST /tasks/:id/reviews/:review/send.
nonisolated struct ReviewSend: Encodable, Sendable {
    var findings: [Int]
}

/// What asking for a review and sending its findings answer.
nonisolated struct ReviewAnswer: Decodable, Sendable {
    var agent: AgentStatus?
}

extension AppSession {
    /// Asks for an AI review of a task's pull request.
    func requestReview(taskId: Int, url: String? = nil) async {
        do {
            let answer: ReviewAnswer = try await client().send("POST", "/tasks/\(taskId)/reviews", body: ReviewAsk(url: url))
            show(.success, answer.agent?.online == false ? "Queued for the Mac helper" : "AI review started")
            didChangeData()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    /// Writes the chosen findings to the agent that wrote the code.
    func sendFindings(taskId: Int, review: Int, findings: [Int]) async {
        do {
            let answer: ReviewAnswer = try await client().send("POST", "/tasks/\(taskId)/reviews/\(review)/send", body: ReviewSend(findings: findings))
            show(.success, answer.agent?.online == false ? "Queued for the Mac helper" : "Sent to the author")
            didChangeData()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }

    func dismissReview(taskId: Int, review: Int) async {
        do {
            let _: ReviewAnswer = try await client().send("POST", "/tasks/\(taskId)/reviews/\(review)/dismiss")
            didChangeData()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}
