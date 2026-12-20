#if os(macOS)
import Foundation

/// Turns the two transcribed tracks and the call's diarization into one transcript, and back out of Markdown for renaming.
nonisolated enum CTTranscript {
    enum Speaker: Hashable, Codable, Sendable {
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

    struct Line: Equatable, Codable, Sendable {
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
        return merge(mic: mic, callLines: callLines, call: call)
    }

    /// Merges the mic with call lines whose speakers are already decided (a chunk mapped onto the call's speakers so far).
    static func merge(mic: [CTSegment], callLines: [Line], call: [CTSegment]) -> [Line] {
        let micLines = mic.filter { !isEcho($0, of: call) }.map { Line(speaker: .you, start: $0.start, end: $0.end, text: $0.text) }
        let ordered = (micLines + callLines).sorted { ($0.start, $0.speaker == .you ? 0 : 1) < ($1.start, $1.speaker == .you ? 0 : 1) }
        return appending(ordered, to: [])
    }

    /// Adds lines after `existing`, joining a speaker's back-to-back lines (also across a chunk boundary).
    static func appending(_ lines: [Line], to existing: [Line]) -> [Line] {
        var joined = existing
        for line in lines {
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

    // MARK: Chunks

    /// Where one known speaker's sample sits at the start of a stitched file.
    struct Reference: Equatable, Sendable {
        var speaker: Int
        var start: Double
        var end: Double
    }

    /// Reads diarization of a stitched file (the known speakers' samples, then a new chunk from `chunkStart`): each chunk voice that
    /// shares a cluster with a sample is that known speaker; the rest are new, numbered after `known` in the order they first speak.
    /// Returns the chunk's turns, in the chunk's own time, with those numbers.
    static func mapChunk(turns: [CTSpeakerTurn], references: [Reference], chunkStart: Double, known: Int) -> [CTSpeakerTurn] {
        var overlap: [Int: [Int: Double]] = [:]
        for turn in turns {
            for reference in references {
                let shared = min(turn.end, reference.end) - max(turn.start, reference.start)
                if shared > 0 { overlap[turn.speaker, default: [:]][reference.speaker, default: 0] += shared }
            }
        }
        var numbers = overlap.compactMapValues { $0.max { ($0.value, -$0.key) < ($1.value, -$1.key) }?.key }
        var next = known + 1
        var mapped: [CTSpeakerTurn] = []
        for turn in turns.sorted(by: { $0.start < $1.start }) where turn.end > chunkStart {
            let number = numbers[turn.speaker] ?? {
                defer { next += 1 }
                numbers[turn.speaker] = next
                return next
            }()
            mapped.append(CTSpeakerTurn(start: max(0, turn.start - chunkStart), end: turn.end - chunkStart, speaker: number))
        }
        return mapped
    }

    /// The best stretch to keep as a speaker's sample: their longest turn, trimmed to at most `limit` seconds.
    static func sample(for speaker: Int, in turns: [CTSpeakerTurn], limit: Double = 10) -> (start: Double, end: Double)? {
        guard let longest = turns.filter({ $0.speaker == speaker }).max(by: { ($0.end - $0.start) < ($1.end - $1.start) }),
              longest.end - longest.start >= 1 else { return nil }
        let start = longest.start + min(0.3, (longest.end - longest.start) / 10)
        return (start, min(longest.end, start + limit))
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
    /// `ended` nil: still recording, so the note says it is a transcript so far.
    /// `label` follows the heading ("· Transcript") when the transcript has a notes file beside it.
    static func markdown(title: String, lines: [Line], started: Date, ended: Date?, pauses: [Pause] = [], you: String = "You", label: String? = nil,
                         timeZone: TimeZone = .current, locale: Locale = .current) -> String {
        let clock = Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, timeZone: timeZone)
        let day = Date.FormatStyle(locale: locale, timeZone: timeZone).day().month(.abbreviated).year()
        let speakers = Set(lines.map(\.speaker)).count
        var text = "# \(title), \(started.formatted(day))\(label.map { " · \($0)" } ?? "")\n\n"
        if let ended {
            text += "*Recorded \(started.formatted(clock))–\(ended.formatted(clock)) · \(speakers) \(speakers == 1 ? "speaker" : "speakers")*\n\n"
            if lines.isEmpty { text += "*No speech was recognised in this recording.*\n" }
        } else {
            text += "*Recording since \(started.formatted(clock)) · the transcript so far, added every minute or two*\n\n"
        }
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

    // MARK: Updating a note as it fills in

    /// The note's new text after another chunk, given what is there now (`current`) and what pm last saved (`written`). Speakers you
    /// renamed are learnt and kept (`render` draws the transcript with them). What you typed is kept: text added after the transcript
    /// stays after it, text above the "*Recording…*" line stays above it, and if you edited the transcript itself, only the new lines
    /// are added at the end.
    static func reconcile(current: String, written: String?, renames: [String: String], you: String?,
                          render: ([String: String]) -> String) -> (content: String, renames: [String: String]) {
        var renames = renames
        guard let written, current != written else { return (render(renames), renames) }
        // Renames: the same speakers in the same order, some under new names.
        let before = speakers(in: written, samples: 0, you: you).map(\.label)
        let after = speakers(in: current, samples: 0, you: you).map(\.label)
        var changed: [String: String] = [:]
        if before.count == after.count {
            for (old, new) in zip(before, after) where old != new {
                changed[old] = new
                renames[renames.first { $0.value == old }?.key ?? old] = new
            }
        }
        let was = renaming(written, changed)
        let rendered = render(renames)
        if current == was { return (rendered, renames) }
        if current.hasPrefix(was) { return (rendered + current.dropFirst(was.count), renames) }
        let (aboveNow, regionNow) = split(current)
        let (_, regionWas) = split(was)
        let (_, regionNew) = split(rendered)
        if let regionNow, regionNow == regionWas, let regionNew { return (aboveNow + regionNew, renames) }
        // Lines that were already there (even if you have since edited them) are not added again.
        let have = Set(current.components(separatedBy: "\n") + was.components(separatedBy: "\n"))
        let added = (regionNew ?? rendered).components(separatedBy: "\n").filter { $0.hasPrefix("**") && !have.contains($0) }
        return (added.isEmpty ? current : current + "\n\n" + added.joined(separator: "\n\n") + "\n", renames)
    }

    /// The note before the "*Recording…*" or "*Recorded…*" line, and from it to the end (nil when there is no such line).
    private static func split(_ text: String) -> (String, String?) {
        guard let range = text.range(of: "\n*Recording since ") ?? text.range(of: "\n*Recorded ") else { return (text, nil) }
        return (String(text[..<range.lowerBound]), String(text[range.lowerBound...]))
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
        let after = lines.firstIndex { $0.hasPrefix("*Recorded ") || $0.hasPrefix("*Recording since ") } ?? lines.firstIndex { $0.hasPrefix("# ") }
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

/// A recorded meeting's folder: Notes.md (yours, never written by pm) beside Transcript.md (filled in as the call goes).
nonisolated enum CTMeeting {
    static let notesFile = "Notes.md"
    static let transcriptFile = "Transcript.md"

    /// "Meeting with Example Co 2026-12-11": the title and day, safe as a folder name.
    static func folderName(_ title: String, _ day: Date, timeZone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: day)
        let date = String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
        let safe = title.replacingOccurrences(of: #"[/\\:*?"<>|#]+"#, with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: ".- ").union(.whitespacesAndNewlines))
        return "\(String((safe.isEmpty ? "Meeting" : safe).prefix(60))) \(date)"
    }

    /// The meeting folder's path inside the folders a note's ties give it ("" when it has none).
    static func path(base: String, folder: String, file: String) -> String {
        [base, folder, file].filter { !$0.isEmpty }.joined(separator: "/")
    }

    enum Delete: Sendable { case notes, transcript, both }

    /// What a delete choice removes, in order (the transcript first, so a recording stops before anything else), and which note to
    /// open afterwards: the one left behind when the note being viewed is among those deleted.
    static func deletion(_ choice: Delete, notes: Int, transcript: Int, viewing: Int) -> (ids: [Int], open: Int?) {
        let ids: [Int] = switch choice {
        case .notes: [notes]
        case .transcript: [transcript]
        case .both: [transcript, notes]
        }
        let left = [notes, transcript].filter { !ids.contains($0) }
        return (ids, ids.contains(viewing) ? left.first : nil)
    }

    /// The other file of a meeting's pair: Transcript.md for Notes.md and the other way round (nil for any other note).
    static func companion(of path: String) -> String? {
        let parts = path.split(separator: "/").map(String.init)
        guard parts.count >= 2, let file = parts.last else { return nil }
        let other: String
        switch file {
        case notesFile: other = transcriptFile
        case transcriptFile: other = notesFile
        default: return nil
        }
        return (parts.dropLast() + [other]).joined(separator: "/")
    }

    /// What Notes.md starts with: the same heading as the meeting, the attendees when the calendar named them (room to add them when not), and room for notes and action items.
    static func notesTemplate(title: String, started: Date, timeZone: TimeZone = .current, locale: Locale = .current, attendees: [String] = []) -> String {
        let day = Date.FormatStyle(locale: locale, timeZone: timeZone).day().month(.abbreviated).year()
        return "# \(title), \(started.formatted(day))\n\n**Attendees:** \(attendees.joined(separator: ", "))\n\n## Notes\n\n- \n\n## Action items\n\n- [ ] \n"
    }
}
#endif

