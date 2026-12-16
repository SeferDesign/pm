import UIKit
import UniformTypeIdentifiers

/// The "New task in PM" item in the share sheet. An extension has no sign-in of its own, so it gathers the text (or the page's
/// address) that was shared and hands it to pm, which opens the same New task form as anywhere else with the title and the
/// description started from it.
final class ShareViewController: UIViewController {
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { await handOff() }
    }

    private func handOff() async {
        await send(NewTaskLink.url(text: await sharedText()))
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
