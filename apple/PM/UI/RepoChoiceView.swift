import SwiftUI
import SeferUI
import SeferBrand

/// Asks which of a project's folders a launch should use, when the project has more than one.
struct RepoChoiceView: View {
    @Environment(AppSession.self) private var session
    var choice: RepoChoice

    private func name(_ path: String) -> String {
        path.split(separator: "/").last.map(String.init) ?? path
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Which folder?").font(Theme.heading)
            Text("This project has more than one. Choose which one to work in.").font(Theme.small).foregroundStyle(Theme.secondary)
            VStack(spacing: 0) {
                ForEach(choice.repos, id: \.self) { repo in
                    Button { session.answerRepoChoice(repo) } label: {
                        HStack(spacing: 10) {
                            Lucide("folder").foregroundStyle(Theme.secondary)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(name(repo)).font(Theme.body)
                                Text(repo).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.head)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 8).padding(.horizontal, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.hover)
                    if repo != choice.repos.last { Hairline() }
                }
            }
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.divider))
            HStack { Spacer(); Button("Cancel") { session.answerRepoChoice(nil) }.keyboardShortcut(.cancelAction).buttonStyle(.cancel) }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 420)
        .presentationDetents([.medium])
    }
}

extension View {
    /// Shows the "which folder?" question when a launch asks it.
    func repoChooser(inDecidePanel: Bool = false) -> some View { modifier(RepoChooserModifier(inDecidePanel: inDecidePanel)) }
}

private struct RepoChooserModifier: ViewModifier {
    @Environment(AppSession.self) private var session
    var inDecidePanel: Bool

    private var shown: Bool { inDecidePanel == session.decidingInPanel }

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { shown ? session.repoChoice : nil }, set: { if $0 == nil && shown { session.answerRepoChoice(nil) } })) { choice in
            RepoChoiceView(choice: choice).environment(session)
        }
    }
}

extension View {
    /// Asks whether pm's repository may be switched to main when an update finds it on another branch.
    func updateSwitchAlert() -> some View { modifier(UpdateSwitchModifier()) }
}

private struct UpdateSwitchModifier: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
        content.alert("Switch to main to update?", isPresented: Binding(get: { session.updateSwitch != nil }, set: { if !$0 { session.answerUpdateSwitch(false) } })) {
            Button("Switch to main and update") { session.answerUpdateSwitch(true) }
            Button("Cancel", role: .cancel) { session.answerUpdateSwitch(false) }
        } message: {
            Text("Your pm repository is on \(session.updateSwitch?.branch ?? "another branch"). The update checks out main, pulls it and installs it, and leaves the repository on main.")
        }
    }
}
