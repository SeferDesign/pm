import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The "New task in PM" item in the share sheet. An extension has no sign-in of its own, so it gathers the text (or the page's
/// address) that was shared and hands it to pm. It lists the projects the app last saw (it writes them into the container the two
/// share): one tap on a project opens pm, which makes the task there at once. "Edit first" opens the New task form instead, and
/// with no projects known yet (pm has not run) it does that straight away.
final class ShareViewController: UIViewController {
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { await handOff() }
    }

    private func handOff() async {
        let text = await sharedText()
        guard NewTaskLink.url(text: text) != nil else { return finish(failed: "There was no text to put in a task.") }
        let projects = ProjectChoices.read()
        guard !projects.isEmpty else { return await send(NewTaskLink.url(text: text)) }
        let picker = ShareProjectList(text: text, projects: projects, lastChosen: ProjectChoices.lastChosen,
                                      choose: { [weak self] project in
                                          ProjectChoices.lastChosen = project.id
                                          Task { await self?.send(NewTaskLink.url(text: text, addingTo: project.id)) }
                                      },
                                      edit: { [weak self] in Task { await self?.send(NewTaskLink.url(text: text)) } },
                                      cancel: { [weak self] in self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled)) })
        let host = UIHostingController(rootView: picker)
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }

    private func send(_ url: URL?) async {
        guard let url else { return finish(failed: "There was no text to put in a task.") }
        guard await open(url) else { return finish(failed: "pm could not be opened. Open it and try again.") }
        extensionContext?.completeRequest(returningItems: nil)
    }

    /// What was shared as one piece of text: the text itself, then the address if it is not in the text already.
    private func sharedText() async -> String {
        var parts: [String] = []
        var links: [String] = []
        for item in extensionContext?.inputItems as? [NSExtensionItem] ?? [] {
            if let text = item.attributedContentText?.string, !text.isEmpty { parts.append(text) }
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                   let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, !url.isFileURL {
                    links.append(url.absoluteString)
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                          let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String, !text.isEmpty {
                    parts.append(text)
                }
            }
        }
        var seen = Set<String>()
        let all = (parts + links.filter { link in !parts.contains { $0.contains(link) } }).filter { seen.insert($0).inserted }
        return all.joined(separator: "\n\n")
    }

    /// Share extensions are not allowed `UIApplication.shared`, but the running application is still in the responder chain, and
    /// that is the way apps like this one are opened from a share sheet.
    private func open(_ url: URL) async -> Bool {
        if let context = extensionContext, await context.open(url) { return true }
        var responder: UIResponder? = self
        while let current = responder {
            if current is UIApplication {
                unsafeBitCast(current, to: ApplicationOpener.self).open(url, options: [:], completionHandler: nil)
                return true
            }
            responder = current.next
        }
        return false
    }

    private func finish(failed message: String) {
        let alert = UIAlertController(title: "New task in PM", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
            self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
        })
        present(alert, animated: true)
    }
}

/// `UIApplication.open(_:options:completionHandler:)`, which the SDK marks unavailable in an extension.
@objc private protocol ApplicationOpener {
    @objc(openURL:options:completionHandler:)
    func open(_ url: URL, options: [UIApplication.OpenExternalURLOptionsKey: Any], completionHandler: ((Bool) -> Void)?)
}

/// The projects to choose from, the one used last first, then by client. One tap makes the task.
private struct ShareProjectList: View {
    var text: String
    var projects: [ProjectChoice]
    var lastChosen: Int?
    var choose: (ProjectChoice) -> Void
    var edit: () -> Void
    var cancel: () -> Void

    private var last: ProjectChoice? { projects.first { $0.id == lastChosen } }
    private var clients: [(name: String, projects: [ProjectChoice])] {
        Dictionary(grouping: projects.filter { $0.id != lastChosen }, by: { $0.client ?? "" })
            .map { (name: $0.key, projects: $0.value.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }) }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(NewTaskLink.split(text).title).font(.headline).lineLimit(3)
                    if let body = NewTaskLink.split(text).body {
                        Text(body).font(.footnote).foregroundStyle(.secondary).lineLimit(3)
                    }
                } header: { Text("Task") }
                if let last {
                    Section("Last used") { row(last) }
                }
                ForEach(clients, id: \.name) { client in
                    Section(client.name.isEmpty ? "Projects" : client.name) {
                        ForEach(client.projects) { row($0) }
                    }
                }
                Section {
                    Button("Edit first…", action: edit)
                }
            }
            .navigationTitle("Add to a project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) } }
        }
    }

    private func row(_ project: ProjectChoice) -> some View {
        Button { choose(project) } label: {
            HStack {
                Text(project.name)
                Spacer()
                Image(systemName: "plus.circle").foregroundStyle(.secondary)
            }
        }
        .foregroundStyle(.primary)
    }
}
