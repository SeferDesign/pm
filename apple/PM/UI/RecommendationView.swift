import SwiftUI
import SeferBrand

/// The line above a card's actions: what the AI would do and why, or that it is still choosing. The web app's `Recommendation.js`.
struct RecommendationLine: View {
    var pick: Recommendation?
    var pending: Bool

    var body: some View {
        if pending {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("AI is choosing…")
            }
            .font(Theme.small).foregroundStyle(Theme.secondary)
        } else if let pick {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Lucide("sparkles", size: 13).foregroundStyle(Theme.info).accessibilityHidden(true)
                Text("\(Text("AI recommends \(pick.choice.replacingOccurrences(of: "…", with: "")).").foregroundStyle(Theme.info).fontWeight(.medium)) \(pick.reason)")
                    .foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
            }
            .font(Theme.small)
            .accessibilityElement(children: .combine)
        }
    }
}

/// What a card has of its recommendation.
struct RecommendationState: Equatable {
    var key: String?
    var pick: Recommendation?

    func pick(for key: String?) -> Recommendation? { key == self.key ? pick : nil }
    func pending(for key: String?) -> Bool { key != nil && key != self.key }
}

extension View {
    /// Asks the AI once the card has been in front for a moment, so skipping through the loop asks nothing. `key` is nil while the card is not
    /// ready or has nothing to ask.
    func recommending(_ key: String?, into state: Binding<RecommendationState>, session: AppSession, request: @escaping () -> RecommendationRequest) -> some View {
        task(id: key) {
            guard let key, state.wrappedValue.key != key else { return }
            if session.recommendationAsks[key] == nil, (try? await Task.sleep(for: .milliseconds(800))) == nil { return }
            let pick = await session.recommendation(key, request())
            if !Task.isCancelled { state.wrappedValue = RecommendationState(key: key, pick: pick) }
        }
    }
}
