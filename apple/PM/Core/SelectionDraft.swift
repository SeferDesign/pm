import Foundation
import FoundationModels

/// How text selected in another app starts the New task form (the Mac's global shortcut): a short selection is the title, and a
/// longer one (more than ten words) is the description, with a title written for it.
nonisolated enum SelectionDraft {
    /// A selection with more words than this is a description rather than a title.
    static let titleWords = 10
    /// The longest title, as the source would take it.
    static let titleLimit = 200

    struct Draft: Equatable {
        var title = ""
        var details = ""
        /// The title still has to be written (by the model, or `fallbackTitle` when there is none).
        var needsTitle = false
    }

    static func make(from text: String) -> Draft {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return Draft() }
        guard wordCount(trimmed) > titleWords else {
            return Draft(title: String(oneLine(trimmed).prefix(titleLimit)))
        }
        return Draft(details: trimmed, needsTitle: true)
    }

    static func wordCount(_ text: String) -> Int {
        text.split(whereSeparator: \.isWhitespace).count
    }

    private static func oneLine(_ text: String) -> String {
        text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// A title without the model: the first sentence (or line) of the text, cut to eight words.
    static func fallbackTitle(for text: String, words: Int = 8) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let line = trimmed.split(whereSeparator: \.isNewline).first.map(String.init) ?? trimmed
        let sentence = line.range(of: #"[.!?](\s|$)"#, options: .regularExpression).map { String(line[..<$0.lowerBound]) } ?? line
        let all = sentence.split(whereSeparator: \.isWhitespace)
        let title = all.prefix(words).joined(separator: " ")
        return String((all.count > words ? title + "…" : title).prefix(titleLimit))
    }

    /// The model's answer as a title: one line, no quotes or closing full stop.
    static func clean(_ answer: String) -> String {
        var title = answer.split(whereSeparator: \.isNewline).first.map(String.init) ?? answer
        title = title.trimmingCharacters(in: CharacterSet(charactersIn: "\"'“”‘’*# ").union(.whitespacesAndNewlines))
        if title.hasSuffix(".") { title.removeLast() }
        return String(title.prefix(titleLimit))
    }
}

/// Writes a task title for a longer text, with the model on this device (nothing leaves it), or from the text's own first
/// sentence when there is no model, it is too slow or it has nothing to say.
nonisolated enum TaskTitleWriter {
    static let instructions = """
        You write the title of a task from the text someone selected. Reply with the title only: at most eight words, specific, \
        in plain words, starting with a verb when the text asks for something to be done. No quotes and no full stop.
        """

    static func title(for text: String, timeout: TimeInterval = 10) async -> String {
        let model = SystemLanguageModel.default
        guard model.isAvailable else { return SelectionDraft.fallbackTitle(for: text) }
        let prompt = String(text.prefix(4000))
        let answer: String? = await withTaskGroup(of: String?.self) { group in
            group.addTask {
                let session = LanguageModelSession(model: model, instructions: Instructions(instructions))
                return try? await session.respond(to: prompt, options: GenerationOptions(temperature: 0.2)).content
            }
            group.addTask {
                try? await Task.sleep(for: .seconds(timeout))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        let written = answer.map(SelectionDraft.clean) ?? ""
        return written.isEmpty ? SelectionDraft.fallbackTitle(for: text) : written
    }
}
