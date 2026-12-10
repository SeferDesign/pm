import SwiftUI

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
            Text("This project has more than one. Choose which to use for the \(choice.action).").font(Theme.small).foregroundStyle(Theme.secondary)
            VStack(spacing: 0) {
                ForEach(choice.repos, id: \.self) { repo in
                    Button { session.answerRepoChoice(repo) } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "folder").foregroundStyle(Theme.secondary)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(name(repo)).font(Theme.body)
                                Text(repo).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1).truncationMode(.head)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 8).padding(.horizontal, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if repo != choice.repos.last { Divider().overlay(Theme.divider) }
                }
            }
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.divider))
            HStack { Spacer(); Button("Cancel") { session.answerRepoChoice(nil) }.keyboardShortcut(.cancelAction) }
        }
        .padding(18)
        .frame(minWidth: 320, idealWidth: 420)
        .presentationDetents([.medium])
    }
}

extension View {
    /// Shows the "which folder?" question when a launch asks it.
    func repoChooser() -> some View { modifier(RepoChooserModifier()) }
}

private struct RepoChooserModifier: ViewModifier {
    @Environment(AppSession.self) private var session

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { session.repoChoice }, set: { if $0 == nil { session.answerRepoChoice(nil) } })) { choice in
            RepoChoiceView(choice: choice).environment(session)
        }
    }
}
