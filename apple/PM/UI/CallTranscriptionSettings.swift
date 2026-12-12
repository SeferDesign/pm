#if os(macOS)
import SwiftUI
import UserNotifications

/// Settings → Call Transcription: a numbered checklist that installs what recording needs (downloaded, never bundled), then a
/// five-second test that proves capture, the engine and the models work.
struct CallTranscriptionSettings: View {
    @State private var model = CallTranscription.shared
    @State private var speak = true
    @State private var confirmingRemove = false
    @State private var usage: Int64 = 0

    private var installer: CTInstaller { model.installer }

    var body: some View {
        @Bindable var model = model
        Section {
            Text("Record a call in any app (Meet, Zoom, Teams, Slack, ClickUp), transcribe it on this Mac and label who said what. No audio or transcript leaves the Mac. What it needs is downloaded here, not bundled with pm.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }

        Section("1. Audio capture") {
            PermissionRow(title: "Microphone", detail: "Your side of the call.", permission: model.microphone,
                          ask: { Task { await model.requestMicrophone() } },
                          open: { CTPermission.openSystemSettings(systemAudio: false) })
            PermissionRow(title: "System audio", detail: "Everyone else, from whichever app the call is in. pm's own sounds are left out.",
                          permission: model.systemAudio,
                          ask: { Task { await model.requestSystemAudio() } },
                          open: { CTPermission.openSystemSettings(systemAudio: true) })
            LabeledContent("Microphone to record") {
                RichMenuPicker(selection: $model.micUID, options: [.init("", "System default", mark: .symbol("mic"))]
                    + model.inputs.map { .init($0.uid, $0.name, mark: .symbol("mic")) })
            }
            Text("Headphones work best: with speakers, the call is recorded twice (once through your mic).")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }

        Section("2. Transcription engine") {
            ComponentRow(component: CTCatalog.engine, installer: installer,
                         detail: "Open-source speech tools that run on this Mac. \(CTFormat.bytes(CTCatalog.engine.downloadSize)) download.")
        }

        Section("3. Speech model") {
            LabeledContent("Model") {
                RichMenuPicker(selection: $model.modelID, options: CTCatalog.speechModels.map {
                    .init($0.id, $0.label, detail: "\(CTFormat.bytes($0.component.downloadSize)) · \($0.detail)",
                          mark: .symbol(installer.isInstalled($0.component) ? "circle-check" : "download"))
                })
            }
            ComponentRow(component: model.model.component, installer: installer,
                         detail: "\(CTFormat.bytes(model.model.component.downloadSize)) download, \(CTFormat.bytes(model.model.component.diskSize)) on disk.")
            Text("Parakeet is about four times faster than Whisper small.en at the same accuracy on English: an hour's call takes about 5 to 7 minutes on Apple silicon.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }

        Section("4. Speaker models") {
            ComponentRow(component: CTCatalog.speakers, installer: installer,
                         detail: "Tell the voices in the call apart (Speaker 1, 2, 3…). \(CTFormat.bytes(CTCatalog.speakers.downloadSize)) download.")
        }

        Section("5. Test") {
            TestRow(model: model, speak: $speak)
        }

        Section("Recording") {
            LabeledContent("Keep recordings") {
                Picker("Keep recordings", selection: $model.keepDays) {
                    Text("Delete when transcribed").tag(0)
                    Text("For 1 day").tag(1)
                    Text("For 7 days").tag(7)
                    Text("For 30 days").tag(30)
                }
                .labelsHidden().fixedSize()
            }
            Toggle("Add an AI summary above the transcript", isOn: $model.summarize)
            Text("Summary, Decisions and Action items, written by the AI connected to pm (it runs through pm agent). Only the finished transcript is sent, never the audio.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            Toggle("Suggest speaker names with AI after each call", isOn: $model.autoSuggest)
            Text("AI guesses who Speaker 1, 2… are from how people address each other, and the note asks you to confirm each guess with one click. Only the transcript is sent.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            MeetingSuggestionRows(model: model)
            Toggle("Remind me to tell people before every recording", isOn: $model.remindEveryTime)
            Text("The reminder always shows before your first recording. Recording laws vary by place.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }

        Section("Files") {
            LabeledContent("On this Mac") {
                Text(usage == 0 ? "Nothing installed" : CTFormat.bytes(usage)).foregroundStyle(Theme.secondary)
            }
            HStack {
                Button("Remove all call transcription files…", role: .destructive) { confirmingRemove = true }
                    .disabled(usage == 0)
                Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([installer.paths.root]) }
                    .buttonStyle(.quiet).disabled(usage == 0)
            }
            Text(installer.paths.root.path.replacingOccurrences(of: NSHomeDirectory(), with: "~"))
                .font(Theme.mono).foregroundStyle(Theme.tertiary).textSelection(.enabled)
        }
        .confirmationDialog("Remove all call transcription files?", isPresented: $confirmingRemove) {
            Button("Remove \(CTFormat.bytes(usage))", role: .destructive) {
                model.removeAll()
                updateUsage()
            }
        } message: {
            Text("The engine and models are deleted and the steps above go back to Not installed. Notes already made are kept.")
        }
        .onAppear { model.refresh(); updateUsage() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in model.refresh() }
        .onChange(of: installer.statuses) { updateUsage() }
    }

    private func updateUsage() {
        let installer = installer
        Task.detached(priority: .utility) {
            let bytes = installer.diskUsage()
            await MainActor.run { usage = bytes }
        }
    }
}

/// "Suggest recording meetings": a notification just before a meeting with a video call starts.
struct MeetingSuggestionRows: View {
    @Bindable var model: CallTranscription
    private var suggester = MeetingSuggester.shared

    init(model: CallTranscription) { self.model = model }

    var body: some View {
        Toggle("Suggest recording when a video call is about to start", isOn: $model.suggestMeetings)
            .task { await suggester.refreshNotifications(ask: false) }
        Text("pm reads your calendars (the ones Planning counts) and, a few minutes before a meeting with a Meet, Zoom, Teams or Webex link, sends a notification with a Record button. It picks the likely client or project from the invitation's title, text and guests' email addresses, with the AI on this Mac when the names do not say.")
            .font(Theme.small).foregroundStyle(Theme.secondary)
        if model.suggestMeetings {
            LabeledContent("Notify me") {
                Picker("Notify me", selection: $model.suggestLead) {
                    ForEach([1, 2, 5, 10], id: \.self) { Text($0 == 1 ? "1 minute before" : "\($0) minutes before").tag($0) }
                }
                .labelsHidden().fixedSize()
            }
            if suggester.notifications == .denied {
                Label("Notifications for pm are off. Turn them on in System Settings → Notifications.", icon: "triangle-alert")
                    .font(Theme.small).foregroundStyle(Theme.primary)
            }
        }
    }
}

private struct PermissionRow: View {
    var title: String
    var detail: String
    var permission: CTPermission
    var ask: () -> Void
    var open: () -> Void

    var body: some View {
        LabeledContent {
            HStack(spacing: 8) {
                switch permission {
                case .granted: StatusText("Allowed", icon: "circle-check", color: Theme.success)
                case .denied:
                    StatusText("Not allowed", icon: "circle-x", color: Theme.danger)
                    Button("Open System Settings", action: open)
                case .notAsked: Button("Allow…", action: ask)
                }
            }
        } label: {
            Text(title)
            Text(detail)
        }
    }
}

private struct StatusText: View {
    var text: String
    var icon: String
    var color: Color

    init(_ text: String, icon: String, color: Color) {
        self.text = text
        self.icon = icon
        self.color = color
    }

    var body: some View {
        HStack(spacing: 4) {
            Lucide(icon, size: 13)
            Text(text)
        }
        .font(Theme.small).foregroundStyle(color)
    }
}

/// One component's status (Not installed / Installing 42% / Installed / Failed) and the one button that moves it on.
private struct ComponentRow: View {
    var component: CTComponent
    var installer: CTInstaller
    var detail: String

    var body: some View {
        let status = installer.status(component)
        LabeledContent {
            HStack(spacing: 8) {
                switch status {
                case .notInstalled:
                    StatusText("Not installed", icon: "circle-dashed", color: Theme.secondary)
                    Button("Install") { installer.install(component) }
                case .downloading(let fraction):
                    ProgressView(value: fraction).frame(width: 90)
                    Text("Installing \(Int(fraction * 100))%").font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit()
                    Button("Cancel") { installer.cancel(component) }
                case .verifying:
                    ProgressView().controlSize(.small)
                    Text("Checking…").font(Theme.small).foregroundStyle(Theme.secondary)
                case .installed:
                    StatusText("Installed", icon: "circle-check", color: Theme.success)
                    Button("Remove") { installer.remove(component) }.buttonStyle(.quiet)
                case .cancelled:
                    StatusText("Cancelled", icon: "circle-x", color: Theme.secondary)
                    Button("Resume") { installer.install(component) }
                case .failed:
                    StatusText("Failed", icon: "triangle-alert", color: Theme.danger)
                    Button("Retry") { installer.install(component) }
                }
            }
        } label: {
            Text(component.title)
            if case .failed(let message) = status {
                Text(message).foregroundStyle(Theme.danger)
            } else {
                Text(detail)
            }
        }
    }
}

private struct TestRow: View {
    var model: CallTranscription
    @Binding var speak: Bool

    var body: some View {
        LabeledContent {
            switch model.test {
            case .recording(let started):
                HStack(spacing: 10) {
                    Circle().fill(Theme.danger).frame(width: 8, height: 8)
                    TimelineView(.periodic(from: started, by: 1)) { context in
                        Text("Recording… \(max(0, 5 - Int(context.date.timeIntervalSince(started))))s").font(Theme.small).monospacedDigit()
                    }
                }
            case .transcribing:
                HStack(spacing: 6) {
                    ProgressView().controlSize(.small)
                    Text("Transcribing…").font(Theme.small).foregroundStyle(Theme.secondary)
                }
            default:
                Button("Record 5 seconds and transcribe") { Task { await model.runTest(speak: speak) } }
                    .disabled(!model.isReady)
            }
        } label: {
            Text("End-to-end test")
            Text(model.isReady ? "Say something while it records." : "Finish steps 1 to 4 first.")
        }
        if model.recorder.isRecording {
            LevelRow(title: "Microphone", level: model.recorder.micLevel)
            LevelRow(title: "Call audio", level: model.recorder.callLevel)
        }
        Toggle("Say a test sentence aloud during the test", isOn: $speak)
            .disabled(model.recorder.isRecording)
        switch model.test {
        case .passed(let result):
            ResultView(result: result)
        case .failed(let message):
            StatusText(message, icon: "triangle-alert", color: Theme.danger)
        default:
            EmptyView()
        }
    }
}

private struct LevelRow: View {
    var title: String
    var level: Float

    var body: some View {
        LabeledContent(title) {
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.divider)
                    Capsule().fill(Theme.accent).frame(width: proxy.size.width * CGFloat(min(1, level)))
                }
            }
            .frame(width: 160, height: 6)
            .animation(.linear(duration: 0.1), value: level)
        }
    }
}

private struct ResultView: View {
    var result: CallTranscription.Result

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            StatusText("Working: transcribed in \(String(format: "%.1f", result.seconds))s", icon: "circle-check", color: Theme.success)
            line("You (microphone)", result.mic, heard: result.micPeak > 0.02)
            line("Call audio", result.call, heard: result.callPeak > 0.02)
            if !result.call.isEmpty {
                Text("\(result.speakers) \(result.speakers == 1 ? "voice" : "voices") found in the call audio.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
    }

    private func line(_ title: String, _ text: String, heard: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(Theme.heading)
            if text.isEmpty {
                Text(heard ? "Sound was recorded but no words were recognised." : "Nothing was heard. Check the level meters and permissions.")
                    .font(Theme.small).foregroundStyle(heard ? Theme.secondary : Theme.danger)
            } else {
                Text("\u{201C}\(text)\u{201D}").font(Theme.small).textSelection(.enabled)
            }
        }
    }
}
#endif
