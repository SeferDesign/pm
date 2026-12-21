import SwiftUI
import SeferUI
import SeferBrand

/// Where pm's own repository is on the Mac (`pm_repo` in `PATCH /settings`, shared with the web app). With it set, "Update available" checks out
/// main, pulls and installs from it through pm agent (`make install-mac`, or `make install-iphone` from an iPhone or iPad), asking first when the
/// folder is on another branch. The Mac app can browse for it; on iPhone and iPad it is typed, because the folder is on another computer.
struct PMRepoField: View {
    @Environment(AppSession.self) private var session
    @State private var path = ""
    @State private var saved = ""
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            LabeledContent("pm repository") {
                HStack(spacing: 8) {
                    TextField("pm repository", text: $path, prompt: Text("/Users/you/sites/pm"))
                        .labelsHidden().font(Theme.mono).autocorrectionDisabled().textInputAutocapitalizationNever()
                        .multilineTextAlignment(.trailing)
                        .focused($focused)
                        .onSubmit { Task { await save() } }
                    #if os(macOS)
                    Button { choose() } label: { Label("Choose…", icon: "folder-open") }.buttonStyle(.quiet).labelStyle(.titleAndIcon)
                    #endif
                }
            }
            Text("Where pm itself is checked out on your Mac. With it set, Update available checks out main, pulls and installs from there (make install-mac, or make install-iphone from an iPhone or iPad) through pm agent, asking first if the folder is on another branch. Without it, it opens the release.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }
        .onChange(of: focused) { _, now in if !now { Task { await save() } } }
        .task {
            // What the app already knows shows at once; the server's answer follows.
            if saved.isEmpty, let known = session.updateRepo { saved = known; path = known }
            if let setting: AgentAppSetting = try? await session.get("/settings") { adopt(setting.pmRepo) }
        }
    }

    private func adopt(_ value: String?) {
        let clean = AppSession.repoPath(value)
        saved = clean ?? ""
        path = saved
        session.updateRepo = clean
        session.updateRepoLoaded = true
    }

    private func save() async {
        let next = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard next != saved else { return }
        do {
            let result: AgentAppSetting = try await session.client().send("PATCH", "/settings", body: AgentAppSetting(pmRepo: next))
            adopt(result.pmRepo)
        } catch {
            path = saved
            session.show(.failure, error.localizedDescription)
        }
    }

    #if os(macOS)
    private func choose() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        panel.message = "Choose where pm's repository is"
        panel.directoryURL = URL(fileURLWithPath: path.isEmpty ? NSHomeDirectory() + "/sites" : (path as NSString).expandingTildeInPath)
        if panel.runModal() == .OK, let url = panel.url {
            path = url.path
            Task { await save() }
        }
    }
    #endif
}
