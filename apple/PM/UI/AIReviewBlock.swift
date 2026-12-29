import SDCPower
import SwiftUI
import SeferUI
import SeferBrand

/// The AI review of the review card's pull request: a second agent's findings, to send to the one that wrote it or to dismiss. Nothing here
/// stops a merge. While it runs the task is read again until it has an answer.
struct AIReviewBlock: View {
    @Environment(AppSession.self) private var session
    var taskId: Int
    var review: AIReview
    /// The pull request's commit now, when GitHub has said.
    var head: String?
    /// Asks for another review.
    var again: () -> Void
    @State private var ticked: Set<Int>
    @State private var unfolded: Bool
    @State private var busy = false

    init(taskId: Int, review: AIReview, head: String?, unfolded: Bool = false, again: @escaping () -> Void) {
        self.taskId = taskId
        self.review = review
        self.head = head
        self.again = again
        _ticked = State(initialValue: review.mustFixIndices)
        _unfolded = State(initialValue: unfolded)
    }

    private var state: AIReview.State { review.state(head: head) }
    private var folds: Bool { state == .passed || state == .sent || state == .stale }
    private var shown: Bool { !review.findings.isEmpty && (state == .changes || (folds && unfolded)) }
    private var canSend: Bool { state == .changes || state == .passed }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    heading.fixedSize()
                    note.fixedSize()
                    Spacer(minLength: 8)
                    controls
                }
                VStack(alignment: .leading, spacing: 8) {
                    FlowLayout(spacing: 8) { heading; note }
                    HStack(spacing: 8) { controls }
                }
            }
            if state == .failed, let error = review.error { Text(error).font(Theme.small).foregroundStyle(Theme.secondary) }
            if shown {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(review.findings.enumerated()), id: \.offset) { index, finding in row(index, finding) }
                }
            }
            if state == .changes, let meets = review.meetsTask {
                (Text("Does what was asked: ").fontWeight(.medium).foregroundStyle(Theme.primary) + Text(meets).foregroundStyle(Theme.secondary))
                    .font(Theme.body).fixedSize(horizontal: false, vertical: true)
            }
            if state == .changes || (state == .passed && unfolded && !ticked.isEmpty) { footer }
        }
        .accessibilityElement(children: .contain)
        .task(id: state == .running) {
            guard state == .running else { return }
            await Power.shared.every(Pace(onScreen: .seconds(5))) {
                guard let next: TaskDetail = try? await session.get("/tasks/\(taskId)") else { return }
                if AIReview.of(next.aiReviews, url: review.prUrl) != review { session.didChangeData() }
            }
        }
    }

    private var heading: some View {
        HStack(spacing: 6) {
            icon.accessibilityHidden(true)
            Text(review.title(state)).font(BrandFont.sized(13, weight: .semibold)).foregroundStyle(Theme.primary)
                .fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
        }
    }

    @ViewBuilder private var icon: some View {
        switch state {
        case .running: ProgressView().controlSize(.mini)
        case .failed: Lucide("triangle-alert", size: 14).foregroundStyle(Theme.danger)
        case .stale, .changes: Lucide("triangle-alert", size: 14).foregroundStyle(Theme.inProgress)
        case .passed: Lucide("circle-check", size: 14).foregroundStyle(Theme.success)
        case .sent: Lucide("send", size: 14).foregroundStyle(Theme.secondary)
        }
    }

    private var note: some View {
        TimelineView(.periodic(from: .now, by: 30)) { timeline in
            HStack(spacing: 8) {
                ForEach(review.notes(state, now: timeline.date), id: \.self) { Text($0).font(Theme.small).foregroundStyle(Theme.secondary) }
            }
        }
    }

    @ViewBuilder private var controls: some View {
        if let link = review.link, !link.isEmpty { Button("Open in T3 Code") { AgentLinks.open(link) }.buttonStyle(.quiet).fixedSize() }
        if state == .stale || state == .failed {
            Button(action: again) { Label(state == .failed ? "Try again" : "Review again", icon: "rotate-cw") }.buttonStyle(.quiet).fixedSize()
        }
        if folds && !review.findings.isEmpty {
            Button { withAnimation(BrandMotion.fold) { unfolded.toggle() } } label: { Lucide(unfolded ? "chevron-up" : "chevron-down", size: 14) }
                .buttonStyle(.quiet).accessibilityLabel(unfolded ? "Hide findings" : "Show findings").help(unfolded ? "Hide findings" : "Show findings")
        }
        if state == .passed || state == .failed {
            Button { dismiss() } label: { Lucide("x", size: 14) }.buttonStyle(.quiet).disabled(busy).accessibilityLabel("Dismiss the review").help("Dismiss")
        }
    }

    private func row(_ index: Int, _ finding: AIReview.Finding) -> some View {
        HStack(alignment: .top, spacing: 10) {
            if canSend {
                let on = ticked.contains(index)
                Button { if ticked.remove(index) == nil { ticked.insert(index) } } label: {
                    Lucide(on ? "square-check" : "square", size: 16).foregroundStyle(on ? Theme.accent : Theme.secondary)
                        .frame(width: 24, height: 20).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Send: \(finding.title)")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(finding.title).font(Theme.body.weight(.medium)).foregroundStyle(Theme.primary)
                FlowLayout(spacing: 10) {
                    Text(finding.levelText).font(Theme.small).foregroundStyle(finding.isMustFix ? Theme.danger : Theme.secondary)
                    if let place = finding.place { Text(place).font(BrandFont.sized(11, .caption, design: .monospaced)).foregroundStyle(Theme.secondary).textSelection(.enabled) }
                }
                if let why = finding.why, !why.isEmpty { Text(why).font(Theme.body).foregroundStyle(Theme.secondary).textSelection(.enabled) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var footer: some View {
        HStack(spacing: 8) {
            Spacer(minLength: 0)
            if state == .changes { Button("Dismiss") { dismiss() }.buttonStyle(.quiet).disabled(busy).fixedSize() }
            // With findings to fix, sending them is the page's filled button; after a pass, Merge stays it.
            if state == .changes { sendButton.buttonStyle(.prominent) } else { sendButton.buttonStyle(.quiet) }
        }
    }

    private var sendButton: some View {
        Button { send() } label: { Label("Send \(ticked.count) to author", icon: "send") }.disabled(busy || ticked.isEmpty).fixedSize()
    }

    private func send() {
        busy = true
        Task {
            await session.sendFindings(taskId: taskId, review: review.id, findings: ticked.sorted())
            busy = false
        }
    }

    private func dismiss() {
        busy = true
        Task {
            await session.dismissReview(taskId: taskId, review: review.id)
            busy = false
        }
    }
}
