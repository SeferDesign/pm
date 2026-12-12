#if os(macOS)
import Foundation
import Testing
@testable import PM

struct CallTranscriptTests {
    private func seg(_ start: Double, _ end: Double, _ text: String) -> CTSegment { CTSegment(start: start, end: end, text: text) }
    private func turn(_ start: Double, _ end: Double, _ speaker: Int) -> CTSpeakerTurn { CTSpeakerTurn(start: start, end: end, speaker: speaker) }

    @Test func mergesBothTracksByTimeAndNumbersSpeakersInOrder() {
        let mic = [seg(0, 3, "Thanks for joining."), seg(20, 23, "Great, see you Monday.")]
        let call = [seg(4, 8, "Happy to be here."), seg(9, 12, "Morning all."), seg(13, 18, "Shall we start?")]
        // Diarization calls them 5 and 2; the first to speak becomes Speaker 1.
        let turns = [turn(3.8, 8.2, 5), turn(8.9, 12.5, 2), turn(12.8, 18.5, 5)]
        let lines = CTTranscript.merge(mic: mic, call: call, turns: turns)
        #expect(lines.map(\.speaker) == [.you, .other(1), .other(2), .other(1), .you])
        #expect(lines.map(\.text) == ["Thanks for joining.", "Happy to be here.", "Morning all.", "Shall we start?", "Great, see you Monday."])
    }

    @Test func aSegmentGoesToTheSpeakerItOverlapsMost() {
        #expect(CTTranscript.speaker(for: seg(0, 10, "x"), in: [turn(0, 3, 0), turn(3, 10, 1)]) == 1)
        // No overlap: the nearest turn.
        #expect(CTTranscript.speaker(for: seg(20, 21, "x"), in: [turn(0, 3, 0), turn(22, 30, 1)]) == 1)
        // No diarization (a quiet call): one speaker.
        #expect(CTTranscript.speaker(for: seg(0, 1, "x"), in: []) == 0)
    }

    @Test func joinsASpeakersBackToBackLines() {
        let lines = CTTranscript.merge(mic: [seg(0, 2, "One."), seg(2.5, 4, "Two."), seg(10, 11, "Three.")], call: [], turns: [])
        #expect(lines.map(\.text) == ["One. Two.", "Three."])
        #expect(lines[0].end == 4)
    }

    @Test func dropsMicLinesThatEchoTheCall() {
        let call = [seg(5, 9, "The payment integration is finished now")]
        // Without headphones the mic hears the call too.
        let echo = seg(5.1, 8.9, "payment integration is finished now")
        let reply = seg(5.5, 7, "Oh good, thanks")
        #expect(CTTranscript.isEcho(echo, of: call))
        #expect(!CTTranscript.isEcho(reply, of: call))
        #expect(!CTTranscript.isEcho(seg(20, 22, "payment integration is finished now"), of: call))
        let lines = CTTranscript.merge(mic: [echo, reply], call: call, turns: [turn(5, 9, 0)])
        #expect(lines.map(\.speaker) == [.other(1), .you])
    }

    @Test func pausesMoveLaterTimesOn() {
        let pauses = [CTTranscript.Pause(at: 60, length: 300)]
        #expect(CTTranscript.wallOffset(30, pauses: pauses) == 30)
        #expect(CTTranscript.wallOffset(90, pauses: pauses) == 390)
    }

    @Test func writesTheNote() {
        let utc = TimeZone(identifier: "UTC")!
        let started = Date(timeIntervalSince1970: 1_796_983_320) // 2026-12-11 10:02 UTC
        let lines = [CTTranscript.Line(speaker: .you, start: 2, end: 4, text: "Thanks everyone for joining."),
                     CTTranscript.Line(speaker: .other(1), start: 65, end: 70, text: "Happy to be here.")]
        let text = CTTranscript.markdown(title: "Meeting with Example Co", lines: lines, started: started, ended: started.addingTimeInterval(2_700),
                                         timeZone: utc, locale: Locale(identifier: "en_GB"))
        #expect(text == """
        # Meeting with Example Co, 11 Dec 2026

        *Recorded 10:02–10:47 · 2 speakers*

        **You** (10:02): Thanks everyone for joining.

        **Speaker 1** (10:03): Happy to be here.


        """)
    }

    @Test func labelsTheRecordersSideWithTheirName() {
        let started = Date(timeIntervalSince1970: 1_796_983_320)
        let lines = [CTTranscript.Line(speaker: .you, start: 0, end: 2, text: "Hi all."), CTTranscript.Line(speaker: .other(1), start: 3, end: 4, text: "Hello.")]
        let text = CTTranscript.markdown(title: "Call", lines: lines, started: started, ended: started.addingTimeInterval(60), you: "Alex Morgan",
                                         timeZone: TimeZone(identifier: "UTC")!, locale: Locale(identifier: "en_GB"))
        #expect(text.contains("**Alex Morgan** (10:02): Hi all."))
        #expect(!text.contains("**You**"))
        // Renaming lists the call's speakers, not the person who recorded it.
        #expect(CTTranscript.speakers(in: text, you: "Alex Morgan").map(\.label) == ["Speaker 1"])
        #expect(CTTranscript.recorderLabel(" Alex Morgan ") == "Alex Morgan")
        #expect(CTTranscript.recorderLabel("") == "You")
        #expect(CTTranscript.recorderLabel(nil) == "You")
        #expect(CTTranscript.recorderLabel("**") == "You")
    }

    @Test func aMeetingIsAFolderWithNotesAndATranscript() {
        let utc = TimeZone(identifier: "UTC")!
        let day = Date(timeIntervalSince1970: 1_796_983_320)
        #expect(CTMeeting.folderName("Meeting with Example Co", day, timeZone: utc) == "Meeting with Example Co 2026-12-11")
        #expect(CTMeeting.folderName("Q&A: pricing / scope?", day, timeZone: utc) == "Q&A- pricing - scope 2026-12-11")
        #expect(CTMeeting.folderName("  ", day, timeZone: utc) == "Meeting 2026-12-11")
        #expect(CTMeeting.path(base: "Example Co/Site", folder: "Call 2026-12-11", file: "Notes.md") == "Example Co/Site/Call 2026-12-11/Notes.md")
        #expect(CTMeeting.path(base: "", folder: "Call 2026-12-11", file: "Notes.md") == "Call 2026-12-11/Notes.md")
        #expect(CTMeeting.companion(of: "Example Co/Call 2026-12-11/Notes.md") == "Example Co/Call 2026-12-11/Transcript.md")
        #expect(CTMeeting.companion(of: "Call 2026-12-11/Transcript.md") == "Call 2026-12-11/Notes.md")
        #expect(CTMeeting.companion(of: "Notes.md") == nil)
        #expect(CTMeeting.companion(of: "Example Co/Ideas.md") == nil)
        let notes = CTMeeting.notesTemplate(title: "Call", started: day, timeZone: utc, locale: Locale(identifier: "en_GB"))
        #expect(notes.hasPrefix("# Call, 11 Dec 2026\n\n**Attendees:** "))
        #expect(notes.contains("## Action items"))
        let transcript = CTTranscript.markdown(title: "Call", lines: [], started: day, ended: nil, label: "Transcript", timeZone: utc, locale: Locale(identifier: "en_GB"))
        #expect(transcript.hasPrefix("# Call, 11 Dec 2026 · Transcript\n\n*Recording since 10:02"))
    }

    @Test func findsAndRenamesSpeakers() {
        let text = """
        # Meeting

        **You** (10:02): Thanks for joining, Dana.

        **Speaker 1** (10:02): Happy to be here.

        **Speaker 2** (10:03): Morning.

        **Speaker 1** (10:04): Shall we look at the launch plan for the booking site?
        """
        let speakers = CTTranscript.speakers(in: text, samples: 1)
        #expect(speakers == [.init(label: "Speaker 1", samples: ["Shall we look at the launch plan for the booking site?"]), .init(label: "Speaker 2", samples: ["Morning."])])
        let renamed = CTTranscript.renaming(text, ["Speaker 1": " Dana ", "Speaker 2": ""])
        #expect(renamed.contains("**Dana** (10:02): Happy"))
        #expect(renamed.contains("**Dana** (10:04)"))
        #expect(renamed.contains("**Speaker 2** (10:03)"))
        #expect(!renamed.contains("Speaker 1"))
        // A name can be changed again later.
        #expect(CTTranscript.speakers(in: renamed).map(\.label) == ["Dana", "Speaker 2"])
    }

    @Test func putsTheSummaryAboveTheTranscript() {
        let note = "# Meeting, 11 Dec 2026\n\n*Recorded 10:02–10:47 · 2 speakers*\n\n**You** (10:02): Hi.\n"
        let summary = CTTranscript.summaryMarkdown(summary: "A kickoff.", decisions: ["Ship Monday"], actionItems: [])
        let merged = CTTranscript.inserting(summary: summary, into: note)
        #expect(merged.hasPrefix("# Meeting, 11 Dec 2026\n\n*Recorded 10:02–10:47 · 2 speakers*\n\n## Summary"))
        #expect(merged.contains("## Decisions\n\n- Ship Monday"))
        #expect(!merged.contains("## Action items"))
        #expect(merged.contains("## Transcript\n\n**You** (10:02): Hi."))
    }

    @Test func jobsRoundTrip() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "pm-ct-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let job = CTJob(id: "meeting-1", title: "Meeting with Example Co", project: 4, started: Date(timeIntervalSince1970: 1_796_983_320),
                        pauses: [.init(at: 10, length: 5)], modelID: "parakeet-tdt-0.6b-v2-int8", summarize: true, noteID: 9, speaker: "Alex Morgan", stage: .processing)
        job.write(to: folder)
        #expect(CTJob.read(folder) == job)
        #expect(CTClock.text(65) == "1:05")
        #expect(CTClock.text(3_725) == "1:02:05")
    }
}
#endif
