import SwiftUI
import SeferUI

/// A task's own page: one small chip, as New Task has it, saying the size ("M") or "None" while there is none (the row's label already says Estimate), with the sizes (XS 15
/// minutes to XL 240) and *No estimate* in its menu. A length that is no size (the planner's own, or the source's, which is said) is the
/// chip's text. Only in pm.
struct EstimateField: View {
    @Environment(AppSession.self) private var session
    var task: PMTask

    private var other: String? {
        guard EstimateSize.of(task.estimateMinutes) == nil, let shown = task.shownEstimate else { return nil }
        return task.estimateMinutes == nil ? "\(Clock.duration(shown)) (source)" : Clock.duration(shown)
    }

    var body: some View {
        RichMenuPicker(selection: Binding(get: { task.estimateMinutes ?? 0 },
                                          set: { minutes in Task { _ = await session.update(task, estimateMinutes: .some(minutes > 0 ? minutes : nil)) } }),
                       options: EstimateSize.allCases.map { .init($0.minutes, $0.title, detail: Clock.duration($0.minutes), mark: .symbol("clock")) }
                           + (task.estimateMinutes == nil ? [] : [.init(-1, "No estimate", mark: .symbol("x"))]),
                       placeholder: other ?? "None", quiet: true)
            // A quiet field's text lines up with the other values, its padding hanging to the left.
            .fixedSize().padding(.leading, -8)
            .help(task.estimateMinutes == nil && other != nil ? "Estimated at its source" : "How long it is expected to take. Only in pm.")
    }
}
