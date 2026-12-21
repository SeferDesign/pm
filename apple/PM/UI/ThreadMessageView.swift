import SwiftUI
import SeferUI
import SeferBrand

/// Writes to an agent thread that is already open. Type whatever you like; a `/` starts the name of a skill, suggested from the ones on
/// the Mac as in Claude Code, and the Skills menu lists them all. The text goes to the thread as typed, a busy agent takes it as its next
/// turn, and one waiting on a question as the answer.
struct ThreadMessageView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    var task: PMTask
    var thread: TaskThread
    @State private var text = ""
    /// Wait for the agent to finish its turn, and show what it replied.
    @State private var waitForReply = false
    /// Nil until pm has answered; empty when `pm agent` has not listed any yet.
    @State private var skills: [AgentSkill]?
    @FocusState private var focused: Bool

    private var suggestions: [AgentSkill] {
        guard let skills, let query = SkillSuggestions.query(in: text) else { return [] }
        return SkillSuggestions.matches(skills, query: query)
    }

    private var ready: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Message the agent").font(Theme.heading)
            Text("It goes to the thread as it is: a busy agent takes it as its next turn, and one waiting on a question as the answer.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            TextEditor(text: $text)
                .font(Theme.body)
                .focused($focused)
                .scrollContentBackground(.hidden)
                .padding(6)
                .frame(minHeight: 140)
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider))
                .accessibilityLabel("Message")
            if !suggestions.isEmpty { suggestionList }
            if let skills, skills.isEmpty {
                Text("No skills to suggest yet: pm agent lists the ones on your Mac a minute after it starts. You can still type /name yourself.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
            Toggle(isOn: $waitForReply) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Wait for the reply")
                    Text("pm shows what the agent says when it has finished its turn, while pm agent keeps running on your Mac.")
                        .font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
            HStack {
                Menu {
                    ForEach(skills ?? []) { skill in
                        Button("/\(skill.name)", icon: "slash") { text = SkillSuggestions.applying(skill, to: text); focused = true }
                    }
                } label: { Label("Skills", icon: "slash") }
                    .menuIcons()
                    .fixedSize()
                    .disabled(skills?.isEmpty ?? true)
                    .help("Pick a skill to run")
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button { send() } label: { Label("Send", icon: "send") }
                    .buttonStyle(.prominent)
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(!ready)
            }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 460)
        .presentationDetents([.medium, .large])
        .task {
            focused = true
            skills = (try? await session.get("/agent/skills") as AgentSkills)?.skills ?? []
        }
    }

    private var suggestionList: some View {
        VStack(spacing: 0) {
            ForEach(suggestions) { skill in
                Button { text = SkillSuggestions.applying(skill, to: text) } label: {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("/\(skill.name)").font(Theme.body)
                        if let description = skill.description, !description.isEmpty {
                            Text(description).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 6).padding(.horizontal, 10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.hover)
                if skill.id != suggestions.last?.id { Hairline() }
            }
        }
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.divider))
    }

    private func send() {
        guard ready, let threadId = thread.threadId else { return }
        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        dismiss()
        let wait = waitForReply
        let label = thread.title
        Task { await session.sendThreadMessage(taskId: task.id, threadId: threadId, text: message, waitForReply: wait, label: label) }
    }
}
