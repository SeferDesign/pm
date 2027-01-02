import Foundation
import SDCChat

// What pm puts into `Autocomplete`: `@` (and `#` in chat) searches clients, projects, tasks and notes. What a choice does depends on the field.

/// Things in pm by what is typed after its triggers.
@MainActor
final class PMReferenceSource: AutocompleteSource {
    let triggers: [AutocompleteTrigger]
    private let session: AppSession
    private let make: (PMReferenceSource, ChatReference, AutocompleteToken) -> AutocompleteItem?
    private var found = SearchResults.empty
    private var notes: [PMNote] = []
    private var clients: [Client] = []
    private var read: String?
    /// The web app's address, as last heard.
    var web: String? { read ?? session.knownWebURLs.first }

    init(triggers: [AutocompleteTrigger], session: AppSession = Shared.session, make: @escaping (PMReferenceSource, ChatReference, AutocompleteToken) -> AutocompleteItem?) {
        self.triggers = triggers
        self.session = session
        self.make = make
    }

    func items(for token: AutocompleteToken) -> [AutocompleteItem] {
        let overview = session.overview
        let held = session.todayTasks + (overview?.focus ?? []) + (overview?.active ?? []) + session.attentionTasks + session.waitingTasks
        return ChatReference.matches(token.query, tasks: held + found.tasks, projects: session.projects + found.projects, clients: found.clients + clients, notes: notes)
            .compactMap { make(self, $0, token) }
    }

    /// Reads from the server, a moment after typing stops.
    func load(_ token: AutocompleteToken) async {
        if read == nil { read = await session.webURL() }
        if clients.isEmpty { clients = (try? await session.get("/clients") as [Client]) ?? [] }
        let query = token.query
        guard query.count >= 2 else { found = .empty; notes = []; return }
        try? await Task.sleep(for: .milliseconds(150))
        if Task.isCancelled { return }
        async let results = try? session.get("/search", query: ["q": query]) as SearchResults
        async let written = try? session.get("/notes/pm", query: ["q": query, "limit": "3"]) as [PMNote]
        let (tasks, others) = await (results, written)
        if Task.isCancelled { return }
        found = tasks ?? .empty
        notes = others ?? []
    }

    /// The item as a row, with what choosing it does filled in by the caller.
    static func item(_ reference: ChatReference) -> AutocompleteItem {
        AutocompleteItem(id: reference.id, title: reference.title, detail: reference.detail, icon: ChatAttachment(kind: reference.kind, name: "").symbol)
    }

    /// For a Markdown editor: a choice writes a link. `except` is the note being written; `ignoring` are words after `@` that mean
    /// something else there (a comment's `@ai`).
    static func links(session: AppSession = Shared.session, except: Int? = nil, ignoring: [String] = []) -> PMReferenceSource {
        PMReferenceSource(triggers: [AutocompleteTrigger(character: "@")], session: session) { source, reference, token in
            let query = token.query.lowercased()
            if reference.kind == .note, reference.number == except { return nil }
            if ignoring.contains(where: { query == $0 || query.hasPrefix($0 + " ") }) { return nil }
            var item = item(reference)
            item.insert = reference.markdown(web: source.web)
            return item
        }
    }
}

extension Autocomplete {
    /// The lists of a Markdown editor that only links (a task's description or a comment).
    static func pmLinks(ignoring: [String] = []) -> Autocomplete { Autocomplete([PMReferenceSource.links(ignoring: ignoring)]) }
}
