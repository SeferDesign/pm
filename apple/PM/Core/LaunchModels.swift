import Foundation

// What a launch (a job queued for `pm agent`) answers: what it queued, how it stands, and how a message that waited for its reply ended.

nonisolated struct LaunchResult: Decodable, Sendable {
    nonisolated struct Queued: Decodable, Sendable { let id: Int }
    var launch: Queued
    var agent: AgentStatus
    /// Set when the launch also moved the task to in progress at its source.
    var message: String?
}

nonisolated struct QueuedUpdate: Decodable, Sendable {
    var id: Int
}

nonisolated struct LaunchState: Decodable, Sendable {
    var status: String
    var message: String?
    var resultUrl: String?
    /// What the agent replied, for a message that waited for it.
    var output: LaunchReply?
    /// The steps a running launch has reported; an update's say how far it is.
    var progress: [LaunchStep]?
}

nonisolated struct LaunchStep: Decodable, Sendable {
    var text: String?
    var fraction: Double?
}

/// How an agent's run ended after a message that waited for its reply, and what it said: `completed`, `waiting` (for your answer) or a
/// failure's status. Other launches keep other things in `output`; this never fails to read them, it just finds nothing.
nonisolated struct LaunchReply: Decodable, Sendable {
    var status: String?
    var reply: String?
    var error: String?
    /// For an update: `installed`, or `needs_switch` with the `branch` the repository is on (it may be switched to main once you agree).
    var state: String?
    var branch: String?

    private enum Keys: String, CodingKey { case status, reply, error, state, branch }

    init(from decoder: Decoder) throws {
        let values = try? decoder.container(keyedBy: Keys.self)
        status = (try? values?.decodeIfPresent(String.self, forKey: .status)) ?? nil
        reply = (try? values?.decodeIfPresent(String.self, forKey: .reply)) ?? nil
        error = (try? values?.decodeIfPresent(String.self, forKey: .error)) ?? nil
        state = (try? values?.decodeIfPresent(String.self, forKey: .state)) ?? nil
        branch = (try? values?.decodeIfPresent(String.self, forKey: .branch)) ?? nil
    }
}
