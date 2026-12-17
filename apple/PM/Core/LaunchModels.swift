import Foundation

// What a launch (a job queued for `pm agent`) answers: what it queued, how it stands, and how a message that waited for its reply ended.

nonisolated struct LaunchResult: Decodable, Sendable {
    nonisolated struct Queued: Decodable, Sendable { let id: Int }
    var launch: Queued
    var agent: AgentStatus
    /// Set when the launch also moved the task to in progress at its source.
    var message: String?
}

nonisolated struct LaunchState: Decodable, Sendable {
    var status: String
    var message: String?
    var resultUrl: String?
    /// What the agent replied, for a message that waited for it.
    var output: LaunchReply?
}

/// How an agent's run ended after a message that waited for its reply, and what it said: `completed`, `waiting` (for your answer) or a
/// failure's status. Other launches keep other things in `output`; this never fails to read them, it just finds nothing.
nonisolated struct LaunchReply: Decodable, Sendable {
    var status: String?
    var reply: String?
    var error: String?

    private enum Keys: String, CodingKey { case status, reply, error }

    init(from decoder: Decoder) throws {
        let values = try? decoder.container(keyedBy: Keys.self)
        status = (try? values?.decodeIfPresent(String.self, forKey: .status)) ?? nil
        reply = (try? values?.decodeIfPresent(String.self, forKey: .reply)) ?? nil
        error = (try? values?.decodeIfPresent(String.self, forKey: .error)) ?? nil
    }
}
