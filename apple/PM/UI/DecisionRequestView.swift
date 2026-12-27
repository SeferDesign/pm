import SwiftUI
import SeferUI
import SeferBrand

/// What an agent asked, as a card to decide from (SDC-303): the question, what it wrote about it, its screenshots, a button per choice it offered
/// (the recommended one outlined) and a box for any other answer. The answer goes to the thread as a message. The web app's `DecisionRequest.js`.
struct DecisionRequestView: View {
    @Environment(AppSession.self) private var session
    var taskId: Int
    var thread: TaskThread
    /// In Decide, the choices are numbered from here and ⌘ with the number picks one; nil elsewhere (no shortcuts).
    var firstNumber: Int?
    /// Says which agent asks, where more than one does.
    var named = false
    /// The AI's recommendation, when the agent marked none of its choices itself.
    var pick: Recommendation?
    /// Decide scrolls the question and pins the choices and the box under it, as two of these views.
    var part = Part.whole
    /// On Needs Me and in the calm Decide sheet: the question large, full-width choices and a box to answer in.
    var card: ChoiceCardStyle?
    var answered: () -> Void = {}
    @State private var text = ""
    @FocusState private var replyFocused: Bool
    @Environment(\.brandCalm) private var calm

    /// The calm card, on a task. Decide keeps its own.
    private var tinted: Bool { calm && firstNumber == nil && part == .whole }

    enum Part { case whole, question, choices }

    /// How long "Answer sent" stays on a card before Decide moves on.
    private static let confirm = Duration.milliseconds(1200)

    var body: some View {
        let mine = session.sentAnswers[thread.id]
        // A new question from the same thread is asked as usual; once pm has dropped the answered one, the note stays while the agent works.
        if let mine, thread.openQuestion.map({ $0 == mine.question }) ?? (thread.status == "working") {
            if part != .choices { answeredNote(mine) }
        } else if let question = thread.openQuestion {
            if let card {
                plainCard(question, card)
            } else if tinted {
                tintedCard(question)
            } else if part == .choices {
                VStack(alignment: .leading, spacing: 10) { replies(question) }
            } else {
                boxed(question)
            }
        }
    }

    /// What the card shows instead of the question once you have answered it: what you said, and where it is.
    private func answeredNote(_ answer: SentAnswer) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                switch answer.state {
                case .sending:
                    ProgressView().controlSize(.small)
                    Text("Sending your answer…")
                case .sent:
                    Lucide("circle-check", size: 15).foregroundStyle(Theme.success).accessibilityHidden(true)
                    Text("Answer sent. The agent is working on it.")
                case .queued:
                    Lucide("clock", size: 15).foregroundStyle(Theme.secondary).accessibilityHidden(true)
                    Text("Answer queued. It goes when the Mac helper on your Mac picks it up.")
                }
            }
            .font(Theme.rowTitle).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
            Text(answer.text).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(3)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Your answer")
    }
    private func boxed(_ question: TaskThread.Question) -> some View {
        let pictures = (question.images ?? []).map { CaptionedPicture(url: $0.url, alt: $0.alt ?? "") }
        return VStack(alignment: .leading, spacing: 10) {
            Chip("Asked you", icon: "message-circle-question", tint: Theme.accent)
            if named, let title = thread.title { Text(title).font(Theme.small).foregroundStyle(Theme.secondary) }
            if let title = question.title, !title.isEmpty {
                Text(title).font(Theme.heading).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
            }
            if let body = question.body, !body.isEmpty { MarkdownView(source: body) }
            if !pictures.isEmpty {
                CaptionedPictures(pictures: pictures, box: thumbnailBox)
                    .environment(\.pictureGallery, pictures.map { GalleryPicture(alt: $0.alt, url: $0.url) })
            }
            if part == .whole { replies(question) }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.divider))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("The agent asks")
    }

    private func plainCard(_ question: TaskThread.Question, _ style: ChoiceCardStyle) -> some View {
        let pictures = (question.images ?? []).map { CaptionedPicture(url: $0.url, alt: $0.alt ?? "") }
        let options = question.options ?? []
        return VStack(alignment: .leading, spacing: 8) {
            if named, let title = thread.title { Text(title).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary) }
            if let title = question.title, !title.isEmpty { ChoiceHeadline(text: title) }
            if let body = question.body, !body.isEmpty { MarkdownView(source: body) }
            if !pictures.isEmpty {
                CaptionedPictures(pictures: pictures, box: nil).environment(\.pictureGallery, pictures.map { GalleryPicture(alt: $0.alt, url: $0.url) })
            }
            ChoiceGap(style: style)
            ForEach(Array(options.enumerated()), id: \.offset) { index, option in
                ChoiceOption(title: option.label + (option.recommended == true ? " (recommended)" : ""), detail: option.detail, index: index, style: style) {
                    answer("\(index + 1). \(option.label)", question)
                }
            }
            HStack(spacing: 8) {
                TextField("Reply…", text: $text, axis: .vertical).lineLimit(1...5).textFieldStyle(.plain).font(BrandFont.sized(14))
                    .focused($replyFocused)
                    .onSubmit { if !reply.isEmpty { answer(reply, question) } }
                    .accessibilityLabel("Reply")
                if !reply.isEmpty {
                    Button("Send") { answer(reply, question) }.buttonStyle(.plain).font(BrandFont.sized(14, weight: .medium)).foregroundStyle(Theme.accent)
                } else if style.keys && !style.full {
                    Text("R").font(BrandFont.sized(12)).foregroundStyle(Theme.tertiary).accessibilityHidden(true)
                }
            }
            .padding(.horizontal, 15).padding(.vertical, 8)
            .frame(minHeight: style.rowHeight)
            .overlay(RoundedRectangle(cornerRadius: style.radius).strokeBorder(Theme.divider))
        }
        .plainKeys(style.keys) { key in
            if key == "r" { replyFocused = true; return true }
            guard let index = ChoiceOption.index(for: key, count: options.count) else { return false }
            answer("\(index + 1). \(options[index].label)", question)
            return true
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("The agent asks")
    }

    /// Calm: a tinted card, a white row per choice and a plain line to answer in.
    private func tintedCard(_ question: TaskThread.Question) -> some View {
        let pictures = (question.images ?? []).map { CaptionedPicture(url: $0.url, alt: $0.alt ?? "") }
        return VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Agent is asking").font(BrandFont.sized(12, weight: .semibold)).foregroundStyle(Theme.accent)
                if let title = question.title, !title.isEmpty {
                    Text(title).font(BrandFont.sized(16, weight: .semibold)).foregroundStyle(Theme.primary).fixedSize(horizontal: false, vertical: true)
                }
            }
            if let body = question.body, !body.isEmpty { MarkdownView(source: body) }
            if !pictures.isEmpty {
                CaptionedPictures(pictures: pictures, box: nil).environment(\.pictureGallery, pictures.map { GalleryPicture(alt: $0.alt, url: $0.url) })
            }
            ForEach(Array((question.options ?? []).enumerated()), id: \.offset) { index, option in
                Button { answer("\(index + 1). \(option.label)", question) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(option.label + (option.recommended == true ? " (recommended)" : "")).font(BrandFont.sized(14)).foregroundStyle(Theme.primary)
                        if let detail = option.detail, !detail.isEmpty { Text(detail).font(BrandFont.sized(12)).foregroundStyle(Theme.secondary) }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                    .padding(.horizontal, 14)
                    .background(Theme.canvas, in: RoundedRectangle(cornerRadius: BrandLayout.radiusMedium))
                    .overlay(RoundedRectangle(cornerRadius: BrandLayout.radiusMedium).strokeBorder(Theme.divider))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            HStack(spacing: 8) {
                TextField("Reply…", text: $text, axis: .vertical).lineLimit(1...5).textFieldStyle(.plain).font(BrandFont.sized(14))
                    .onSubmit { if !reply.isEmpty { answer(reply, question) } }
                    .accessibilityLabel("Reply")
                if !reply.isEmpty { Button("Send") { answer(reply, question) }.buttonStyle(.plain).font(BrandFont.sized(14, weight: .medium)).foregroundStyle(Theme.accent) }
            }
            .padding(.top, 6)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.accentSoft, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("The agent asks")
    }

    /// A button per choice, and the box for any other answer.
    @ViewBuilder private func replies(_ question: TaskThread.Question) -> some View {
        let options = question.options ?? []
        // In Decide they sit together on a tint, apart from the card's own actions, short choices two to a row where there is room.
        let deciding = firstNumber != nil
        let columns = deciding && options.count > 1 && options.allSatisfy { $0.label.count <= 40 && ($0.detail ?? "").count <= 90 }
        let group = VStack(alignment: .leading, spacing: 8) {
            if !options.isEmpty {
                LazyVGrid(columns: [columns ? GridItem(.adaptive(minimum: 300), spacing: 8, alignment: .top) : GridItem(.flexible())], spacing: 8) {
                    ForEach(Array(options.enumerated()), id: \.offset) { index, option in
                        let ai = pick?.choice == option.label
                        let number = firstNumber.map { $0 + index }.flatMap { $0 <= 9 ? $0 : nil }
                        let button = Button { answer("\(index + 1). \(option.label)", question) } label: {
                            HStack(alignment: .top, spacing: 8) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(option.label + (option.recommended == true ? " (recommended)" : ai ? " (AI recommends)" : "")).font(Theme.rowTitle).foregroundStyle(Theme.primary)
                                    if let detail = option.detail, !detail.isEmpty { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary) }
                                    if ai, let reason = pick?.reason, !reason.isEmpty {
                                        Label(reason, icon: "wand").font(Theme.small).foregroundStyle(Theme.info)
                                    }
                                }
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                if let number { ShortcutHint(text: "⌘\(number)") }
                            }
                        }
                        .buttonStyle(ChoiceButtonStyle(recommended: option.recommended == true || ai))
                        if let number, let key = "\(number)".first { button.keyboardShortcut(KeyEquivalent(key), modifiers: .command) } else { button }
                    }
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(options.isEmpty ? "Your answer…" : "Something else…", text: $text, axis: .vertical)
                    .lineLimit(1...5)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel(options.isEmpty ? "Your answer" : "Something else")
                Button { answer(reply, question) } label: { Label("Send", icon: "send") }
                    .buttonStyle(.quiet)
                    .disabled(reply.isEmpty)
            }
        }
        if deciding {
            group.padding(8).background(Theme.hover, in: RoundedRectangle(cornerRadius: Theme.radius))
        } else {
            group
        }
    }

    /// Decide is wide on the Mac (SDC-306), so its screenshots can be read there without opening each.
    private var thumbnailBox: CGSize? {
        #if os(macOS)
        firstNumber == nil ? nil : CGSize(width: 360, height: 240)
        #else
        nil
        #endif
    }

    private var reply: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func answer(_ message: String, _ question: TaskThread.Question) {
        guard let threadId = thread.threadId, session.sentAnswers[thread.id]?.state != .sending else { return }
        session.sentAnswers[thread.id] = SentAnswer(question: question, text: message, state: .sending)
        Task {
            let outcome = await session.sendThreadMessage(taskId: taskId, threadId: threadId, text: message, label: thread.title)
            // Not sent: the question is back.
            guard outcome != .failed else { session.sentAnswers[thread.id] = nil; return }
            session.sentAnswers[thread.id] = SentAnswer(question: question, text: message, state: outcome == .sent ? .sent : .queued)
            text = ""
            try? await Task.sleep(for: Self.confirm)
            answered()
        }
    }
}

/// A choice of a card: a row as tall as its text (the package's buttons are one line), the recommended one outlined in the info color.
private struct ChoiceButtonStyle: ButtonStyle {
    var recommended: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            // As tall as its neighbor where two share a row.
            .frame(maxHeight: .infinity, alignment: .top)
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(configuration.isPressed ? Theme.hover : recommended ? Theme.infoSoft : Theme.canvas, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(recommended ? Theme.info : Theme.divider))
            .contentShape(RoundedRectangle(cornerRadius: Theme.radiusSmall))
    }
}
