import SwiftUI
import SeferUI
import SeferBrand
#if os(macOS)
import AppKit
import UniformTypeIdentifiers
#endif

// The fields of the project form that hold a list of things: folders, repositories, and the places a project reads tasks from.
// Each shows what is picked as chips and adds to it from what the connected accounts can see, the way the web form does, rather
// than asking for lines of text.

/// One thing in a picker: a repository, or a ClickUp, Linear or Jira place (the places a project reads from; pm itself needs none).
nonisolated struct PlaceChoice: Identifiable, Hashable, Sendable {
    /// What the project stores for it.
    var reference: String
    var title: String
    /// Where it sits, or the account that sees it.
    var detail: String?
    /// "List", "Space", "Team": what kind of place it is.
    var kind: String?
    var isPrivate = false
    /// What a followed place is matched by (see `ProjectPlace.identity`).
    var identity: String
    var id: String { reference }

    init(reference: String, title: String, detail: String? = nil, kind: String? = nil, isPrivate: Bool = false, identity: String? = nil) {
        self.identity = identity ?? reference
        self.reference = reference
        self.title = title
        self.detail = detail
        self.kind = kind
        self.isPrivate = isPrivate
    }

    init(_ location: SourceLocation, accounts: Bool) {
        self.init(reference: location.reference, title: location.name, detail: [location.path, accounts ? location.account : nil].compactMap { $0 }.joined(separator: " · "), kind: location.kind.capitalized, identity: "\(location.kind):\(location.id)")
    }

    init(_ repo: GithubRepo, accounts: Bool) {
        self.init(reference: repo.fullName, title: repo.fullName, detail: accounts ? repo.account : nil, isPrivate: repo.private ?? false)
    }
}

/// What a picker loads: the choices, and a note for each connected account that could not be read.
nonisolated struct PlaceList: Sendable {
    var choices: [PlaceChoice]
    var problems: [String]
}

/// A picked thing as a chip with a button to take it away.
struct PickedChip<Leading: View>: View {
    var title: String
    var detail: String?
    var onRemove: () -> Void
    @ViewBuilder var leading: Leading

    var body: some View {
        HStack(spacing: 6) {
            leading
            // Never cut off: a long name wraps rather than running past the edge.
            Text(title).fixedSize(horizontal: false, vertical: true)
            if let detail { Text(detail).foregroundStyle(Theme.secondary) }
            Button(action: onRemove) { Lucide("x", size: 11).foregroundStyle(Theme.secondary).frame(width: 18, height: 18).contentShape(Rectangle()) }
                .buttonStyle(.hoverIcon)
                .accessibilityLabel("Remove \(title)")
        }
        .font(Theme.small)
        .foregroundStyle(Theme.primary)
        .padding(.leading, 8).padding(.trailing, 3).padding(.vertical, 3)
        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.divider, lineWidth: 1))
    }
}

/// A searchable list of what a connected account can see, in a sheet. Tapping a row follows it (or stops following it); anything
/// the list does not have can be typed and added as it is.
struct PlacePickerSheet: View {
    @Environment(\.dismiss) private var dismiss
    var title: String
    var source: String
    var prompt: String
    var load: @Sendable (Bool) async throws -> PlaceList
    var isFollowed: (PlaceChoice) -> Bool
    var toggle: (PlaceChoice) -> Void
    /// Turns typed text into something to follow.
    var typed: (String) -> PlaceChoice

    @State private var query = ""
    @State private var list: PlaceList?
    @State private var loading = false
    @State private var error: String?

    private var needle: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var shown: [PlaceChoice] {
        guard let list else { return [] }
        let words = needle.lowercased().split(separator: " ").map(String.init)
        let matching = list.choices.filter { choice in
            words.allSatisfy { "\(choice.title) \(choice.detail ?? "") \(choice.kind ?? "")".lowercased().contains($0) }
        }
        return Array(matching.prefix(200))
    }

    /// Typed text that is not already in the list is offered as it is.
    private var offered: PlaceChoice? {
        guard !needle.isEmpty, !(list?.choices ?? []).contains(where: { $0.reference.caseInsensitiveCompare(needle) == .orderedSame }) else { return nil }
        return typed(needle)
    }

    var body: some View {
        NavigationStack {
            List {
                if let offered {
                    Button { toggle(offered) } label: {
                        row(offered, lead: { Lucide(isFollowed(offered) ? "check" : "plus", size: 14).foregroundStyle(Theme.accent) }, title: "Add “\(offered.title)”", detail: nil)
                    }
                    .buttonStyle(.plain)
                }
                ForEach(shown) { choice in
                    Button { toggle(choice) } label: {
                        row(choice, lead: { SourceLogo(source: source) }, title: choice.title, detail: choice.detail)
                    }
                    .buttonStyle(.plain)
                }
                if loading && list == nil { HStack { ProgressView().controlSize(.small); Text("Loading…").foregroundStyle(Theme.secondary) } }
                if let list, shown.isEmpty, offered == nil, !loading {
                    Text(list.choices.isEmpty ? "Nothing to pick from yet." : "Nothing matches.").foregroundStyle(Theme.secondary)
                }
                if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger) }
                ForEach(list?.problems ?? [], id: \.self) { Text($0).font(Theme.small).foregroundStyle(Theme.danger) }
            }
            .navigationTitle(title)
            #if !os(macOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .searchable(text: $query, prompt: prompt)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .cancellationAction) {
                    Button { Task { await fetch(refresh: true) } } label: { Label("Refresh", icon: "refresh-cw") }.disabled(loading)
                }
            }
        }
        #if os(macOS)
        .frame(width: 460, height: 520)
        #endif
        .task { await fetch(refresh: false) }
    }

    private func row(_ choice: PlaceChoice, @ViewBuilder lead: () -> some View, title: String, detail: String?) -> some View {
        HStack(spacing: 10) {
            lead().frame(width: 16)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    if let kind = choice.kind { Text(kind).foregroundStyle(Theme.secondary) }
                    Text(title).foregroundStyle(Theme.primary)
                    if choice.isPrivate { Lucide("lock", size: 11).foregroundStyle(Theme.secondary).accessibilityLabel("Private") }
                }
                .font(Theme.body)
                if let detail, !detail.isEmpty { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary) }
            }
            Spacer(minLength: 8)
            if isFollowed(choice) { Lucide("check", size: 14).foregroundStyle(Theme.accent).accessibilityLabel("Followed") }
        }
        .contentShape(Rectangle())
    }

    private func fetch(refresh: Bool) async {
        loading = true
        error = nil
        defer { loading = false }
        do { list = try await load(refresh) } catch { self.error = error.localizedDescription }
    }
}

/// The places a project reads tasks from at one source, as chips, with a button that opens a picker of what the connected
/// accounts can see.
struct PlacesField: View {
    @Environment(AppSession.self) private var session
    /// "clickup", "linear" or "jira".
    var source: String
    var title: String
    var prompt: String
    @Binding var places: [ProjectPlace]
    @State private var picking = false

    private var sourceName: String { source == "clickup" ? "ClickUp" : source == "linear" ? "Linear" : "Jira" }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(Theme.small).foregroundStyle(Theme.secondary)
            if !places.isEmpty {
                FlowLayout(spacing: 6) {
                    ForEach(places) { place in
                        PickedChip(title: place.title, detail: place.kindLabel, onRemove: { places.removeAll { $0.reference == place.reference } }) { SourceLogo(source: source, size: 12) }
                    }
                }
            }
            Button { picking = true } label: { Label(places.isEmpty ? "Choose…" : "Add more…", icon: "plus") }
                .buttonStyle(.quiet).labelStyle(.titleAndIcon)
        }
        .padding(.vertical, 2)
        .sheet(isPresented: $picking) {
            PlacePickerSheet(title: title, source: source, prompt: prompt, load: { [source] refresh in
                let found: SourceLocations = try await session.get("/accounts/\(source)/locations", query: refresh ? ["refresh": "true"] : [:])
                return PlaceList(choices: found.locations.map { PlaceChoice($0, accounts: false) }, problems: found.problems ?? [])
            }, isFollowed: { choice in places.contains { $0.identity == choice.identity } }, toggle: { choice in
                if places.contains(where: { $0.identity == choice.identity }) {
                    places.removeAll { $0.identity == choice.identity }
                } else {
                    places.append(ProjectPlace(reference: choice.reference, title: choice.title, kind: choice.kind?.lowercased(), identity: choice.identity))
                }
            }, typed: { PlaceChoice(reference: $0, title: $0) })
        }
    }
}

/// The GitHub or Bitbucket repositories a project follows, as chips, picked from what the connected accounts can see or typed as
/// owner/name (workspace/repo at Bitbucket). Only GitHub can make a new one from here.
struct GithubReposField: View {
    @Environment(AppSession.self) private var session
    /// "github" or "bitbucket".
    var source = "github"
    @Binding var repos: [String]
    /// The project's name, which a new repository is named after.
    var projectName = ""
    @State private var picking = false
    @State private var making = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Repositories").font(Theme.small).foregroundStyle(Theme.secondary)
            if !repos.isEmpty {
                FlowLayout(spacing: 6) {
                    ForEach(repos, id: \.self) { repo in
                        PickedChip(title: repo, detail: nil, onRemove: { repos.removeAll { $0 == repo } }) { SourceLogo(source: source, size: 12) }
                    }
                }
            }
            HStack(spacing: 12) {
                Button { picking = true } label: { Label(repos.isEmpty ? "Choose…" : "Add more…", icon: "plus") }
                    .buttonStyle(.quiet).labelStyle(.titleAndIcon)
                if source == "github" {
                    Button { making = true } label: { Label("New repository…", icon: "plus") }
                        .buttonStyle(.quiet).labelStyle(.titleAndIcon)
                }
            }
        }
        .padding(.vertical, 2)
        .sheet(isPresented: $making) {
            NewRepoSheet(project: projectName) { name in
                if !repos.contains(where: { $0.caseInsensitiveCompare(name) == .orderedSame }) { repos.append(name) }
            }
        }
        .sheet(isPresented: $picking) {
            PlacePickerSheet(title: "\(TaskSource.name(source)) repositories", source: source, prompt: "Search your repositories, or type \(source == "github" ? "owner/name" : "workspace/repo")", load: { refresh in
                let found: GithubRepos = try await session.get("/accounts/\(source)/repos", query: refresh ? ["refresh": "true"] : [:])
                return PlaceList(choices: found.repos.map { PlaceChoice($0, accounts: true) }, problems: found.problems ?? [])
            }, isFollowed: { choice in repos.contains { $0.caseInsensitiveCompare(choice.reference) == .orderedSame } }, toggle: { choice in
                if let index = repos.firstIndex(where: { $0.caseInsensitiveCompare(choice.reference) == .orderedSame }) { repos.remove(at: index) } else { repos.append(choice.reference) }
            }, typed: { PlaceChoice(reference: $0, title: $0) })
        }
    }
}

/// Which connected account reads a source's places: one in particular, or any that can see them.
struct AccountPicker: View {
    var provider: String
    var label: String
    var accounts: [Account]
    @Binding var selection: Int?

    var body: some View {
        let mine = accounts.filter { $0.provider == provider }
        if !mine.isEmpty {
            LabeledContent("Account") {
                RichMenuPicker(selection: $selection, options: [.init(Int?.none, "Any connected account", mark: .source(provider))] + mine.map { account in
                    let named = account.name.flatMap { $0.isEmpty || $0 == account.login ? nil : $0 }
                    return .init(Int?.some(account.id), account.login, detail: named, mark: .avatar(account.avatarUrl, fallback: provider))
                })
            }
            .accessibilityLabel("\(label) account")
        }
    }
}

/// The folders on the Mac a project's agents work in: one is the usual case, and a project that combines repositories has several.
/// The Mac app can browse for them; on iPhone and iPad they are typed, because the folders are on another computer.
struct FoldersField: View {
    @Binding var folders: [String]

    private var rows: [String] { folders.isEmpty ? [""] : folders }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Repository folders").font(Theme.small).foregroundStyle(Theme.secondary)
            ForEach(rows.indices, id: \.self) { index in
                HStack(spacing: 8) {
                    TextField("Folder", text: binding(index), prompt: Text("/Users/you/sites/client/app"))
                        .labelsHidden().font(Theme.mono).autocorrectionDisabled().textInputAutocapitalizationNever()
                    #if os(macOS)
                    Button { choose(index) } label: { Label("Choose…", icon: "folder-open") }.buttonStyle(.quiet).labelStyle(.titleAndIcon)
                    #endif
                    if rows.count > 1 {
                        Button { folders = rows.enumerated().filter { $0.offset != index }.map(\.element) } label: { Lucide("x", size: 12).foregroundStyle(Theme.secondary).frame(width: 22, height: 22).contentShape(Rectangle()) }
                            .buttonStyle(.hoverIcon).accessibilityLabel("Remove folder \(index + 1)")
                    }
                }
            }
            Button { folders = rows + [""] } label: { Label("Add another folder", icon: "plus") }
                .buttonStyle(.quiet).labelStyle(.titleAndIcon).disabled(rows.last?.trimmingCharacters(in: .whitespaces).isEmpty ?? true)
        }
        .padding(.vertical, 2)
    }

    private func binding(_ index: Int) -> Binding<String> {
        Binding(get: { rows.indices.contains(index) ? rows[index] : "" }, set: { value in
            var next = rows
            if next.indices.contains(index) { next[index] = value }
            folders = next
        })
    }

    #if os(macOS)
    private func choose(_ index: Int) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        panel.message = "Choose a repository folder"
        let start = rows[index].isEmpty ? (rows.last { !$0.isEmpty } ?? "") : rows[index]
        panel.directoryURL = URL(fileURLWithPath: start.isEmpty ? NSHomeDirectory() + "/sites" : (start as NSString).expandingTildeInPath)
        if panel.runModal() == .OK, let url = panel.url { binding(index).wrappedValue = url.path }
    }
    #endif
}

extension View {
    /// Paths, repository names and ids are typed exactly: no capital letters or correction on iPhone and iPad.
    @ViewBuilder func textInputAutocapitalizationNever() -> some View {
        #if os(macOS)
        self
        #else
        textInputAutocapitalization(.never)
        #endif
    }
}

// MARK: Timeline

/// A calendar day ("YYYY-MM-DD") as a `Date` in the person's own calendar, at noon, and back: a date picker works in local time, and the API's days have none.
private func localDate(_ day: String) -> Date? {
    let parts = day.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
}

private func dayText(_ date: Date) -> String {
    let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
}

/// A day picker that can be empty: "Set a date" until one is chosen, then the date with a way to clear it.
struct OptionalDayPicker: View {
    var title: String
    @Binding var day: String

    var body: some View {
        if let date = localDate(day) {
            HStack(spacing: 8) {
                DatePicker(title, selection: Binding(get: { localDate(day) ?? date }, set: { day = dayText($0) }), displayedComponents: .date).labelsHidden()
                Button { day = "" } label: { Lucide("x", size: 12) }.buttonStyle(.plain).foregroundStyle(Theme.secondary).accessibilityLabel("Clear \(title.lowercased())")
            }
        } else {
            Button("Set a date") { day = Day.today() }.buttonStyle(.plain).foregroundStyle(Theme.accent)
        }
    }
}

/// The project's target date, and when it is empty what a source says in its place.
struct TargetDateField: View {
    @Binding var day: String
    var project: Project?

    var body: some View {
        LabeledContent("Target date") { OptionalDayPicker(title: "Target date", day: $day) }
        if day.isEmpty, let project, let target = project.targetDate, let source = project.targetDateSource, source != "pm" {
            Text("\(TaskSource.name(source)) says \(Day.label(target)), which is used until you set a date here.").font(Theme.small).foregroundStyle(Theme.secondary)
        }
    }
}

/// A project's milestones: pm's own (a name and a day, added, changed and removed here, each saved as it is changed) and, read only beneath them,
/// the ones its sources report.
struct MilestonesField: View {
    @Environment(AppSession.self) private var session
    var project: Project
    @State private var own: [ProjectMilestone]
    @State private var name = ""
    @State private var day = ""
    @State private var busy = false

    init(project: Project) {
        self.project = project
        _own = State(initialValue: (project.milestones ?? []).filter(\.isOwn))
    }

    private var fromSources: [ProjectMilestone] { (project.milestones ?? []).filter { !$0.isOwn } }

    var body: some View {
        ForEach(own, id: \.identity) { mark in
            HStack(spacing: 8) {
                Text(mark.name)
                Spacer(minLength: 4)
                OptionalDayPicker(title: "Day of \(mark.name)", day: Binding(get: { mark.date }, set: { new in if !new.isEmpty { Task { await change(mark, ["date": .string(new)]) } } }))
                Button { Task { await remove(mark) } } label: { Lucide("x", size: 12) }.buttonStyle(.plain).foregroundStyle(Theme.secondary).accessibilityLabel("Remove \(mark.name)")
            }
            .disabled(busy)
        }
        HStack(spacing: 8) {
            TextField("New milestone", text: $name, prompt: Text("Client review"))
            OptionalDayPicker(title: "New milestone day", day: $day)
            Button("Add") { Task { await add() } }.disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty || day.isEmpty)
        }
        ForEach(fromSources, id: \.identity) { mark in
            HStack(spacing: 8) {
                if let source = mark.source { SourceLogo(source: source, size: 13) }
                Text(mark.name)
                Spacer(minLength: 4)
                Text(Day.label(mark.date)).foregroundStyle(Theme.secondary)
                Lucide("lock", size: 11).foregroundStyle(Theme.secondary).accessibilityLabel("Read only: change it at \(TaskSource.name(mark.source ?? "")) ")
            }
            .font(Theme.small)
        }
    }

    private func add() async {
        await run {
            let made: ProjectMilestone = try await session.client().send("POST", "/projects/\(project.id)/milestones", body: ["name": JSONValue.string(name), "date": .string(day)])
            own = (own + [made]).sorted { $0.date < $1.date }
            name = ""; day = ""
        }
    }

    private func change(_ mark: ProjectMilestone, _ body: [String: JSONValue]) async {
        guard let id = mark.id else { return }
        await run {
            let saved: ProjectMilestone = try await session.client().send("PATCH", "/projects/\(project.id)/milestones/\(id)", body: body)
            own = own.map { $0.id == id ? saved : $0 }.sorted { $0.date < $1.date }
        }
    }

    private func remove(_ mark: ProjectMilestone) async {
        guard let id = mark.id else { return }
        await run {
            let _: APIClient.Empty = try await session.client().send("DELETE", "/projects/\(project.id)/milestones/\(id)")
            own.removeAll { $0.id == id }
        }
    }

    private func run(_ action: () async throws -> Void) async {
        busy = true
        defer { busy = false }
        do {
            try await action()
            session.didChangeData()
        } catch {
            session.show(.failure, error.localizedDescription)
        }
    }
}
