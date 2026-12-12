#if os(macOS)
import Foundation

/// Turns the two transcribed tracks and the call's diarization into one transcript, and back out of Markdown for renaming.
nonisolated enum CTTranscript {
    enum Speaker: Hashable, Sendable {
        /// Whoever recorded the call (everything from the mic), shown with their account's name.
        case you
        /// Speaker 1, 2, 3…, numbered by who speaks first.
        case other(Int)

        /// `you` is the recorder's name ("You" when the account has none).
        func label(you: String = "You") -> String {
            switch self {
            case .you: you
            case .other(let number): "Speaker \(number)"
            }
        }
    }

    struct Line: Equatable, Sendable {
        var speaker: Speaker
        var start: Double
        var end: Double
        var text: String
    }

    /// A pause while recording: `at` seconds into the recording, for `length` seconds of wall-clock time.
    struct Pause: Codable, Equatable, Sendable {
        var at: Double
        var length: Double
    }

    /// Consecutive lines by the same speaker closer than this (seconds) are joined into one.
    static let joinGap = 1.5

    /// Merges the mic (all of it **You**) and the call (each segment given the diarized speaker it overlaps most) by time.
    /// Mic segments that mostly repeat call audio at the same moment (the call coming through speakers into the mic) are dropped.
    static func merge(mic: [CTSegment], call: [CTSegment], turns: [CTSpeakerTurn]) -> [Line] {
        // Number the call's speakers 1, 2, 3… in the order they first speak.
        var numbers: [Int: Int] = [:]
        let callLines: [Line] = call.sorted { $0.start < $1.start }.map { segment in
            let raw = speaker(for: segment, in: turns)
            let number = numbers[raw] ?? {
                let next = numbers.count + 1
                numbers[raw] = next
                return next
            }()
            return Line(speaker: .other(number), start: segment.start, end: segment.end, text: segment.text)
        }
        let micLines = mic.filter { !isEcho($0, of: call) }.map { Line(speaker: .you, start: $0.start, end: $0.end, text: $0.text) }
        let ordered = (micLines + callLines).sorted { ($0.start, $0.speaker == .you ? 0 : 1) < ($1.start, $1.speaker == .you ? 0 : 1) }
        var joined: [Line] = []
        for line in ordered {
            if var last = joined.last, last.speaker == line.speaker, line.start - last.end < joinGap {
                last.text += " " + line.text
                last.end = max(last.end, line.end)
                joined[joined.count - 1] = last
            } else {
                joined.append(line)
            }
        }
        return joined
    }

    /// The diarized speaker a segment overlaps most; with no overlap, the nearest one; with no diarization at all, one speaker.
    static func speaker(for segment: CTSegment, in turns: [CTSpeakerTurn]) -> Int {
        guard !turns.isEmpty else { return 0 }
        var overlap: [Int: Double] = [:]
        for turn in turns {
            let shared = min(segment.end, turn.end) - max(segment.start, turn.start)
            if shared > 0 { overlap[turn.speaker, default: 0] += shared }
        }
        if let best = overlap.max(by: { ($0.value, -$0.key) < ($1.value, -$1.key) }) { return best.key }
        let middle = (segment.start + segment.end) / 2
        return turns.min { distance(middle, $0) < distance(middle, $1) }!.speaker
    }

    private static func distance(_ time: Double, _ turn: CTSpeakerTurn) -> Double {
        time < turn.start ? turn.start - time : time > turn.end ? time - turn.end : 0
    }

    /// A mic segment is an echo when call audio covers at least half of it and says mostly the same words.
    static func isEcho(_ segment: CTSegment, of call: [CTSegment]) -> Bool {
        let length = max(segment.end - segment.start, 0.01)
        let mine = words(segment.text)
        guard !mine.isEmpty else { return true }
        let overlapping = call.filter { min(segment.end, $0.end) - max(segment.start, $0.start) > 0 }
        let covered = overlapping.reduce(0) { $0 + min(segment.end, $1.end) - max(segment.start, $1.start) }
        guard covered / length >= 0.5 else { return false }
        let theirs = overlapping.reduce(into: Set<String>()) { $0.formUnion(words($1.text)) }
        return Double(mine.intersection(theirs).count) / Double(mine.count) >= 0.6
    }

    private static func words(_ text: String) -> Set<String> {
        Set(text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init))
    }

    /// The wall-clock offset (seconds since the recording started) of a moment `time` seconds into the audio, counting pauses.
    static func wallOffset(_ time: Double, pauses: [Pause]) -> Double {
        time + pauses.filter { $0.at <= time }.reduce(0) { $0 + $1.length }
    }

    /// The note: a heading, when it was recorded and how many people spoke, then one paragraph per line.
    static func markdown(title: String, lines: [Line], started: Date, ended: Date, pauses: [Pause] = [], you: String = "You",
                         timeZone: TimeZone = .current, locale: Locale = .current) -> String {
        let clock = Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, timeZone: timeZone)
        let day = Date.FormatStyle(locale: locale, timeZone: timeZone).day().month(.abbreviated).year()
        let speakers = Set(lines.map(\.speaker)).count
        var text = "# \(title), \(started.formatted(day))\n\n"
        text += "*Recorded \(started.formatted(clock))–\(ended.formatted(clock)) · \(speakers) \(speakers == 1 ? "speaker" : "speakers")*\n\n"
        if lines.isEmpty { text += "*No speech was recognised in this recording.*\n" }
        for line in lines {
            let at = started.addingTimeInterval(wallOffset(line.start, pauses: pauses))
            text += "**\(line.speaker.label(you: you))** (\(at.formatted(clock))): \(line.text)\n\n"
        }
        return text
    }

    /// The label for the recorder's side of a call: the account's name, or "You" when it has none.
    static func recorderLabel(_ name: String?) -> String {
        let clean = (name ?? "").replacingOccurrences(of: "*", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? "You" : clean
    }

    // MARK: Renaming

    /// A speaker in a transcript note, with a few of their lines to recognise them by.
    struct Named: Equatable, Sendable {
        var label: String
        var samples: [String]
    }

    /// The speakers in a transcript note other than whoever recorded it (`you`, or "You"), in order of first appearance, with up to
    /// `samples` of their longest lines.
    static func speakers(in markdown: String, samples: Int = 3, you: String? = nil) -> [Named] {
        var order: [String] = []
        var lines: [String: [String]] = [:]
        for line in markdown.split(whereSeparator: \.isNewline) {
            guard let match = line.wholeMatch(of: /\*\*([^*]+)\*\* \([^)]*\): (.*)/) else { continue }
            let label = String(match.1)
            guard label != "You", label != you else { continue }
            if lines[label] == nil { order.append(label) }
            lines[label, default: []].append(String(match.2))
        }
        return order.map { label in
            Named(label: label, samples: Array((lines[label] ?? []).sorted { $0.count > $1.count }.prefix(samples)))
        }
    }

    /// Replaces each speaker's label throughout the transcript ("Speaker 2" → "Dana"). Blank names are left as they were.
    static func renaming(_ markdown: String, _ names: [String: String]) -> String {
        var text = markdown
        for (label, name) in names {
            let clean = name.replacingOccurrences(of: "*", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty, clean != label else { continue }
            text = text.replacingOccurrences(of: "**\(label)** (", with: "**\(clean)** (")
        }
        return text
    }

    /// Puts an AI summary under the "*Recorded …*" line (or the heading), above the transcript.
    static func inserting(summary: String, into markdown: String) -> String {
        var lines = markdown.components(separatedBy: "\n")
        let after = lines.firstIndex { $0.hasPrefix("*Recorded ") } ?? lines.firstIndex { $0.hasPrefix("# ") }
        guard let after else { return summary + "\n\n" + markdown }
        lines.insert(contentsOf: ["", summary.trimmingCharacters(in: .newlines), "", "## Transcript"], at: after + 1)
        return lines.joined(separator: "\n")
    }

    /// Summary, Decisions and Action items as Markdown (empty lists left out), marked as written by AI.
    static func summaryMarkdown(summary: String, decisions: [String], actionItems: [String]) -> String {
        var text = "## Summary\n\n*Written by AI from the transcript; check it against what was said.*\n\n\(summary)\n"
        if !decisions.isEmpty { text += "\n## Decisions\n\n" + decisions.map { "- \($0)" }.joined(separator: "\n") + "\n" }
        if !actionItems.isEmpty { text += "\n## Action items\n\n" + actionItems.map { "- [ ] \($0)" }.joined(separator: "\n") + "\n" }
        return text
    }
}
#endif
