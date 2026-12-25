import Foundation
import FoundationModels

// The planner's AI on this device. Elsewhere (the web app, `pm`) a plan's request is answered by `pm agent`, which runs Claude on
// the Mac. Here, when the model that comes with Apple Intelligence is present and ready, the app answers the request itself:
// the API keeps the request on the plan (`deviceRequest`), the app runs it through the model, and posts what it said to
// POST /plans/:id/proposal, which checks it against the free time exactly as it does Claude's. Nothing leaves the device.
// When the model cannot do it (too big a request, a refusal, an error), the plan settles on the rule-based one with the
// reason, and the AI is asked again through the agent.

/// What the API wants answered: the same rules and facts Claude gets.
nonisolated struct DeviceRequest: Codable, Hashable, Sendable {
    var system: String
    var prompt: String
}

// The answer, in the shape POST /plans/:id/proposal reads (see `planSchema` in api/src/planning/claude.js).

@Generable
nonisolated struct DevicePlanAnswer: Encodable, Sendable {
    @Guide(description: "One or two sentences on the shape of the day or week and the main trade-off.")
    var summary: String
    @Guide(description: "The blocks of work, in time order. Only inside the free slots listed.")
    var blocks: [DevicePlanBlock]
    @Guide(description: "Tasks that cannot fit, each with a short reason.")
    var deferred: [DevicePlanDeferral]
}

@Generable
nonisolated struct DevicePlanBlock: Encodable, Sendable {
    @Guide(description: "The id of one of the tasks (or projects) listed.")
    var taskId: Int
    @Guide(description: "Local start, like 2026-12-09T09:00.")
    var start: String
    @Guide(description: "Local end, like 2026-12-09T10:00.")
    var end: String
    @Guide(description: "Why here, in a dozen words or fewer.")
    var reason: String
}

@Generable
nonisolated struct DevicePlanDeferral: Encodable, Sendable {
    @Guide(description: "The id of one of the tasks (or projects) listed.")
    var taskId: Int
    @Guide(description: "Why it does not fit.")
    var reason: String
}

/// What goes back to the API: the model's answer, or why there is none.
nonisolated struct PlanProposal: Encodable, Sendable {
    var output: DevicePlanAnswer? = nil
    var error: String? = nil
}

nonisolated struct EngineBody: Encodable, Sendable {
    var claude = true
    var engine: String? = nil
}

nonisolated enum DevicePlannerError: LocalizedError, Sendable {
    case tooLarge(tokens: Int, limit: Int)

    var errorDescription: String? {
        switch self {
        case .tooLarge(let tokens, let limit): "the request is too big for the model on this device (\(tokens) of \(limit) tokens)"
        }
    }
}

nonisolated enum DevicePlanner {
    /// Room kept for the answer and the answer's shape, out of the model's context.
    private static let reserved = 1_500

    /// Whether this device has the model, ready to use.
    static var isAvailable: Bool { SystemLanguageModel.default.isAvailable }

    /// What to send as `engine` when asking the API for a plan: "device" when this device can answer it.
    static var engine: String? { isAvailable ? "device" : nil }

    /// Answers the request with the model on this device.
    nonisolated static func answer(_ request: DeviceRequest) async throws -> DevicePlanAnswer {
        let model = SystemLanguageModel.default
        let instructions = Instructions(request.system)
        let used = try await model.tokenCount(for: instructions) + model.tokenCount(for: Prompt(request.prompt))
        if used + reserved > model.contextSize { throw DevicePlannerError.tooLarge(tokens: used + reserved, limit: model.contextSize) }
        let session = LanguageModelSession(model: model, instructions: instructions)
        return try await session.respond(to: request.prompt, generating: DevicePlanAnswer.self, options: GenerationOptions(temperature: 0.2)).content
    }

    /// If `plan` is waiting on this device (an API call made with `engine: "device"` leaves it so), answers it in the background.
    /// The plan screen is already polling, and picks the result up.
    @MainActor
    static func start(_ plan: Plan, session: AppSession) {
        guard plan.isDrafting, let request = plan.deviceRequest, let client = try? session.client() else { return }
        Task { await fulfil(plan.id, request, client: client, session: session) }
    }

    @MainActor
    private static func fulfil(_ id: Int, _ request: DeviceRequest, client: APIClient, session: AppSession) async {
        do {
            let answer = try await answer(request)
            let _: Plan = try await client.send("POST", "/plans/\(id)/proposal", body: PlanProposal(output: answer))
        } catch {
            // The model could not: settle the plan on the rules (saying why), then ask the AI through the agent instead.
            let reason = error.localizedDescription
            if let _: Plan = try? await client.send("POST", "/plans/\(id)/proposal", body: PlanProposal(error: reason)),
               let _: Plan = try? await client.send("POST", "/plans/\(id)/rerun", body: EngineBody()) {
                session.show(.progress, "The model on this device could not plan it (\(reason)), so AI is planning through the Mac helper.")
            }
        }
        session.didChangeData()
    }
}
