import SwiftUI
import SeferUI
import SeferBrand

/// What a calendar event holds, opened from its row: beside the page (the same inspector a task opens in) on the Mac and iPad, a sheet on
/// the iPhone. pm only reads events from your calendar, so this shows them and changes nothing.
struct EventDetailView: View {
    var entry: EventEntry
    @Environment(AppRouter.self) private var router
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    private var event: CalendarEvent { entry.event }

    var body: some View {
        VStack(spacing: 0) {
            // On the Mac the Close button is in the window's toolbar; on the iPhone the sheet has its own.
            #if !os(macOS)
            if sizeClass == .regular { closeBar }
            #endif
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    header
                    VStack(alignment: .leading, spacing: 10) {
                        detail("calendar-days", "Date") { Text(dates) }
                        detail("clock", "Time") {
                            HStack(spacing: 8) {
                                Text(event.when(on: entry.day))
                                if event.free == true { Chip("Free") }
                            }
                        }
                        if let place = event.locationText { detail("map-pin", "Location") { Text(place).textSelection(.enabled) } }
                        if let guests = event.attendees, !guests.isEmpty {
                            detail("users", "Guests") {
                                VStack(alignment: .leading, spacing: 2) {
                                    ForEach(guests) { guest in
                                        if let name = guest.name, !name.isEmpty {
                                            (Text(name) + Text("  \(guest.email)").foregroundStyle(Theme.secondary)).textSelection(.enabled)
                                        } else {
                                            Text(guest.email).textSelection(.enabled)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if let link = event.videoUrl, let url = URL(string: link) {
                        Link(destination: url) { Label("Join", icon: "video").labelStyle(.titleAndIcon) }.buttonStyle(.prominent)
                    }
                    if event.wantsMeetingNote() { meetingActions }
                    if let text = event.description, !text.isEmpty {
                        Hairline()
                        MarkdownView(source: text.replacingOccurrences(of: "\n", with: "  \n"), taskChips: false)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
        #if os(macOS)
        .paneToolbar(help: "Close the event (Esc)") { router.selectedEvent = nil }
        #endif
    }

    /// A meeting with other people, on now or within two days either side: a note for it (its client and guests filled in) and, on
    /// the Mac, a recording of it.
    private var meetingActions: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Button { router.startMeeting(from: MeetingPrefill(event: event, day: entry.day)) } label: { Label("Make a note", icon: "notebook-pen") }
                    .buttonStyle(.quiet)
                    .help("Start a meeting note with the client and the guests filled in")
                #if os(macOS)
                Button { record() } label: { Label("Record", icon: "mic") }
                    .buttonStyle(.quiet)
                    .disabled(calls.recorder.isRecording)
                    .help(calls.recorder.isRecording ? "A meeting is already recording" : calls.isReady ? "Record the call and transcribe it into a note, with the guests as attendees" : "Set up recording in Settings → Call Transcription first")
                #endif
            }
            if let reason = event.place?.reason {
                Text("Client suggested: \(reason).").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
    }

    #if os(macOS)
    private var calls: CallTranscription { CallTranscription.shared }

    /// Opens the Record sheet for the event: its title, link, suggested place and guests in; it starts when you confirm there.
    private func record() {
        var request = CTRecordRequest()
        request.title = event.title
        request.event = CTRecordRequest.Event(key: event.key, url: event.videoUrl, provider: nil)
        request.suggestedClient = event.place?.client
        request.suggestedProject = event.place?.project
        request.suggestionReason = event.place?.reason
        request.attendees = (event.attendees ?? []).map(\.label)
        calls.recordRequest = request
    }
    #endif

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(event.title).font(Theme.title).foregroundStyle(Theme.primary).textSelection(.enabled)
            if let calendar = event.calendar {
                HStack(spacing: 6) {
                    Circle().stroke(event.colorValue, lineWidth: 1.5).frame(width: 8, height: 8)
                    Text(event.account.map { "\(calendar) · \($0)" } ?? calendar).font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
        }
    }

    /// "Mon, Dec 14", or "Mon, Dec 14 – Wed, Dec 16" for an all-day event that runs on.
    private var dates: String {
        let first = Clock.day(event.startLocal), last = Clock.day(event.endLocal)
        return event.allDay && last > first ? "\(Day.label(first)) – \(Day.label(last))" : Day.label(entry.day)
    }

    private func detail<Content: View>(_ icon: String, _ name: String, @ViewBuilder _ content: () -> Content) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Lucide(icon, size: 14).foregroundStyle(Theme.secondary).frame(width: 14).accessibilityLabel(name)
            content().font(Theme.body).foregroundStyle(Theme.primary).frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    #if !os(macOS)
    /// A close button at the top of the pane, where it can be found; Escape does the same.
    private var closeBar: some View {
        HStack {
            Text("Event").font(Theme.small.weight(.medium)).foregroundStyle(Theme.secondary)
            Spacer()
            Button { router.selectedEvent = nil } label: { Lucide("panel-right", size: 16) }
                .buttonStyle(.quiet).accessibilityLabel("Close").keyboardShortcut(.cancelAction).help("Close the event (Esc)")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .overlay(alignment: .bottom) { Hairline() }
    }
    #endif
}
