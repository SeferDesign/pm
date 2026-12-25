import SwiftUI
import SeferUI
import SeferBrand

/// One step of a Workflow, as the stepper lists it.
struct WorkflowStep: Identifiable, Hashable {
    var id: String
    var title: String
}

/// The steps of a Workflow in a row, wrapping on a narrow screen: the one you are on is lit, the ones you have been through carry a tick, the
/// ones ahead cannot be chosen. The same as the web app's `WorkflowSteps`.
struct WorkflowStepper: View {
    var steps: [WorkflowStep]
    var current: String
    /// The furthest step reached; steps up to it can be chosen again.
    var reached: String
    var go: (String) -> Void

    private var at: Int { steps.firstIndex { $0.id == current } ?? 0 }
    private var furthest: Int { max(steps.firstIndex { $0.id == reached } ?? 0, at) }

    var body: some View {
        FlowLayout(spacing: 6) {
            ForEach(Array(steps.enumerated()), id: \.element.id) { index, step in
                let done = index != at && index <= furthest
                Button { go(step.id) } label: {
                    HStack(spacing: 6) {
                        ZStack {
                            Circle().fill(done ? Theme.accent : Theme.hover).frame(width: 16, height: 16)
                            if done { Lucide("check", size: 10).foregroundStyle(.white) } else { Text("\(index + 1)").font(.system(size: 10)).foregroundStyle(Theme.secondary) }
                        }
                        Text(step.title).font(Theme.small).foregroundStyle(index == at ? Theme.primary : Theme.secondary)
                    }
                    .padding(.horizontal, 8).padding(.vertical, 5)
                    .background(index == at ? Theme.accent.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
                    .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(index == at ? Theme.accent.opacity(0.45) : Theme.divider, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(index > furthest)
                .accessibilityAddTraits(index == at ? .isSelected : [])
            }
        }
    }
}

/// Back and Next under a step (or the last step's own action). `next` is hidden on the last step.
struct WorkflowNav<Final: View>: View {
    var steps: [WorkflowStep]
    @Binding var current: String
    @Binding var reached: String
    var canGoOn = true
    @ViewBuilder var final: Final

    private var at: Int { steps.firstIndex { $0.id == current } ?? 0 }

    var body: some View {
        HStack(spacing: 8) {
            Button("Back") { current = steps[at - 1].id }.buttonStyle(.quiet).disabled(at == 0)
            if at == steps.count - 1 {
                final
            } else {
                Button("Next") {
                    current = steps[at + 1].id
                    if (steps.firstIndex { $0.id == reached } ?? 0) < at + 1 { reached = current }
                }
                .buttonStyle(.prominent).disabled(!canGoOn)
            }
            Spacer()
        }
    }
}

/// A text AI drafts and you edit: "Draft with AI" asks `path` (a Workflow's draft route), reads the answer back from
/// `/workflows/drafts/:id` and fills the box. The box stays yours; nothing is saved or sent from here.
struct DraftEditor: View {
    @Environment(AppSession.self) private var session
    var title: String
    var path: String
    var payload: AnyEncodable
    var showsSubject = false
    @Binding var subject: String
    @Binding var text: String
    @State private var asking = false
    @State private var error: String?

    init(title: String, path: String, body: some Encodable & Sendable, showsSubject: Bool = false, subject: Binding<String> = .constant(""), text: Binding<String>) {
        self.title = title
        self.path = path
        self.payload = AnyEncodable(body)
        self.showsSubject = showsSubject
        _subject = subject
        _text = text
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(title).font(Theme.heading).foregroundStyle(Theme.primary)
                Spacer()
                Button { Task { await draft() } } label: { Label(asking ? "Drafting…" : text.isBlank ? "Draft with AI" : "Draft again", icon: "wand").labelStyle(.titleAndIcon) }
                    .buttonStyle(.quiet).disabled(asking)
                if !text.isBlank {
                    Button { Pasteboard.copy(showsSubject && !subject.isBlank ? "Subject: \(subject)\n\n\(text)" : text); session.show(.success, "Copied") } label: { Label("Copy", icon: "clipboard").labelStyle(.titleAndIcon) }
                        .buttonStyle(.quiet)
                }
            }
            if showsSubject { TextField("Subject", text: $subject).textFieldStyle(.roundedBorder) }
            TextEditor(text: $text)
                .font(Theme.body).scrollContentBackground(.hidden).padding(6).frame(minHeight: 150)
                .background(Theme.hover, in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
                .overlay(RoundedRectangle(cornerRadius: Theme.radiusMedium).strokeBorder(Theme.divider, lineWidth: 1))
                .accessibilityLabel(title)
            if let error { Label(error, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.danger).textSelection(.enabled) }
        }
    }

    private func draft() async {
        asking = true
        error = nil
        defer { asking = false }
        do {
            let asked: WorkflowAsked = try await session.client().send("POST", path, body: payload)
            for _ in 0..<120 {
                try await Task.sleep(for: .seconds(2))
                let answer: WorkflowDraft = try await session.get("/workflows/drafts/\(asked.id)")
                guard answer.isFinished else { continue }
                if answer.status == "done", let made = answer.draft {
                    text = made.body
                    if showsSubject { subject = made.subject }
                } else {
                    error = answer.message ?? "AI could not answer."
                }
                return
            }
            error = "No answer from AI. Is the Mac helper running?"
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Lets a view keep "whatever body this route takes" without being generic over it.
nonisolated struct AnyEncodable: Encodable, Sendable {
    private let encodeTo: @Sendable (Encoder) throws -> Void
    init(_ value: some Encodable & Sendable) { encodeTo = { try value.encode(to: $0) } }
    func encode(to encoder: Encoder) throws { try encodeTo(encoder) }
}

/// A date chosen with a switch: "Due" off means none. Used by the rows that take an optional day.
struct OptionalDay: View {
    var title: String
    @Binding var day: Date?

    var body: some View {
        HStack(spacing: 6) {
            Toggle(title, isOn: Binding(get: { day != nil }, set: { day = $0 ? (day ?? .now) : nil })).toggleStyle(.switch).labelsHidden()
                .accessibilityLabel(title)
            if day != nil { DatePicker(title, selection: Binding(get: { day ?? .now }, set: { day = $0 }), displayedComponents: .date).labelsHidden() }
            else { Text(title).font(Theme.small).foregroundStyle(Theme.secondary) }
        }
    }
}
