import Foundation

/// Which of a Decide card's choices the AI would take, and why (SDC-335).
nonisolated struct Recommendation: Hashable, Sendable {
    var choice: String
    var reason: String
}

/// What `POST /recommendations` is asked: the card's choices, about a task or with what the app has in hand (an email).
nonisolated struct RecommendationRequest: Encodable, Sendable {
    var choices: [String]
    var taskId: Int?
    var context: String?
    var why: String
    var today = Day.today()
}

/// `POST /recommendations`, then `GET /recommendations/:id`: `status` is "done" once the AI has answered, or will not.
nonisolated struct RecommendationAnswer: Decodable, Sendable {
    var id: Int?
    var status: String
    var choice: String?
    var reason: String?
}

extension AppSession {
    /// The recommendation for `key`: asked once per card and state of it (skipping round the loop does not ask again), nil when there is none.
    /// One that failed, never came or could not be asked (no AI just now) is asked for again next time. The web app's `lib/recommend.js`.
    func recommendation(_ key: String, _ request: RecommendationRequest) async -> Recommendation? {
        if let running = recommendationAsks[key] { return await running.value }
        let ask = Task<Recommendation?, Never> {
            do {
                var answer: RecommendationAnswer = try await client().send("POST", "/recommendations", body: request)
                var waited = 0
                while answer.status != "done", let id = answer.id {
                    guard waited < 45 else { throw CancellationError() }
                    waited += 1
                    try await Task.sleep(for: .seconds(2))
                    answer = try await get("/recommendations/\(id)")
                }
                // No id: the AI was not asked (the Mac helper is offline, or AI is switched off).
                guard answer.id != nil else { throw CancellationError() }
                return answer.choice.map { Recommendation(choice: $0, reason: answer.reason ?? "") }
            } catch {
                recommendationAsks[key] = nil
                return nil
            }
        }
        recommendationAsks[key] = ask
        return await ask.value
    }
}
