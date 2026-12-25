import Foundation
import PDFKit
import UserNotifications

/// Scope a Project while you work on it: the brief, the request to AI and the proposal you are editing. It is the session's, so leaving
/// the page loses none of it, and the answer is waited for wherever you are.
@Observable
final class ScopeStore {
    enum Phase { case brief, asking, review, creating }
    static let newProject = 0

    var phase = Phase.brief
    var fromNote = false
    var text = ""
    var note = 0
    var client = ""
    var project = ScopeStore.newProject
    var notice: String?
    var drafts = ScopeDrafts()
    var place = ""
    var destination = ""
    var repo = NewRepoDraft()
    /// The project once it is made: trying again after a task failed adds the rest to it.
    var made: (id: Int, name: String, address: String, destinations: [TaskDestination])?
    var error: String?
    /// The request in flight.
    var asking: Task<Void, Never>?
    /// Whether the page is on screen, so an answer that arrives while it is not is announced.
    var visible = false

    /// Says the proposal is ready: in the system's notifications too when the app is not in front.
    static func notify() {
        guard !Platform.isActive else { return }
        let content = UNMutableNotificationContent()
        content.title = "Proposal ready"
        content.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "scope", content: content, trigger: nil))
    }
}

/// The text of a file given as the brief: a PDF's text, else the file read as it is (.md, .txt, .eml).
nonisolated enum BriefFile {
    static let extensions = ["pdf", "md", "markdown", "txt", "eml"]

    static func text(at url: URL) -> String? {
        guard extensions.contains(url.pathExtension.lowercased()) else { return nil }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let found = url.pathExtension.lowercased() == "pdf"
            ? PDFDocument(url: url)?.string
            : (try? String(contentsOf: url, encoding: .utf8)) ?? (try? String(contentsOf: url, encoding: .isoLatin1))
        return found.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
    }

    /// The brief with the files' text after it.
    static func adding(_ urls: [URL], to brief: String) -> String {
        ([brief] + urls.compactMap(text(at:))).filter { !$0.isEmpty }.joined(separator: "\n\n")
    }
}
