import SwiftUI
import SeferUI

/// Every skill on the Mac, searched as you type (by name, then description). Choosing one runs it in the thread; Return runs the first.
struct SkillPickerView: View {
    @Environment(\.dismiss) private var dismiss
    var skills: [AgentSkill]
    var onPick: (AgentSkill) -> Void
    @State private var query = ""
    @FocusState private var focused: Bool

    private var shown: [AgentSkill] {
        SkillSuggestions.matches(skills, query: query.trimmingCharacters(in: .whitespaces).trimmingPrefix("/").description, limit: 200)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Run a skill").font(Theme.heading)
            Text("Choose one to send it to the thread. \(skills.count) on your Mac.").font(Theme.small).foregroundStyle(Theme.secondary)
            TextField("Search skills", text: $query)
                .textFieldStyle(.roundedBorder)
                .focused($focused)
                .onSubmit { if let first = shown.first { pick(first) } }
                .accessibilityLabel("Search skills")
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(shown) { skill in
                        Button { pick(skill) } label: {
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
                        Hairline()
                    }
                    if shown.isEmpty { Text("No skill matches.").font(Theme.small).foregroundStyle(Theme.secondary).padding(10) }
                }
            }
            .frame(minHeight: 200, maxHeight: 360)
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusMedium).strokeBorder(Theme.divider))
            HStack { Spacer(); Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.cancel) }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 440)
        .presentationDetents([.medium, .large])
        .task { focused = true }
    }

    private func pick(_ skill: AgentSkill) {
        dismiss()
        onPick(skill)
    }
}
