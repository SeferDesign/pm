import Foundation

/// One of a project's or client's places at a source: its repository, its ClickUp list, its Linear team, its Jira project.
nonisolated struct QuickLink: Identifiable, Hashable, Sendable {
    var source: String
    var label: String
    var url: URL
    var id: String { url.absoluteString }
}

/// The links that take you straight to a project's or client's things, built from what pm already knows (as the web app's
/// `quickLinks`): GitHub and Bitbucket repositories, ClickUp and Linear places, Jira projects.
nonisolated enum QuickLinks {
    /// Links for one project, or for several (a client's), where `prefix` puts each project's name before its links' labels.
    static func build(for projects: [Project], prefix: Bool = false) -> [QuickLink] {
        var found: [QuickLink] = []
        var seen = Set<String>()
        func add(_ source: String, _ label: String, _ address: String?, project: Project) {
            guard let address, let url = URL(string: address), url.scheme?.hasPrefix("http") == true, seen.insert(url.absoluteString).inserted else { return }
            found.append(QuickLink(source: source, label: prefix ? "\(project.name): \(label)" : label, url: url))
        }
        func name(_ target: SourceTarget) -> String { target.name ?? "\(target.kind ?? "place") \(target.id ?? "")".trimmingCharacters(in: .whitespaces) }
        for project in projects {
            let github = (project.githubRepos ?? []).isEmpty ? [project.githubRepo].compactMap { $0 } : project.githubRepos ?? []
            for repo in github { add("github", repo, "https://github.com/\(repo)", project: project) }
            for target in project.clickupTargets ?? [] { add("clickup", name(target), target.url, project: project) }
            for target in project.linearTargets ?? [] { add("linear", name(target), target.url, project: project) }
            for repo in project.bitbucketRepos ?? [] { add("bitbucket", repo, "https://bitbucket.org/\(repo)", project: project) }
            for target in project.jiraTargets ?? [] { add("jira", name(target), target.url, project: project) }
        }
        return found
    }
}
