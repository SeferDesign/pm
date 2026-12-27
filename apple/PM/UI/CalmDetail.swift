import SwiftUI
import SeferUI
import SeferBrand

// What pm's project and client pages add to the brand's `DetailColumns`: where a thing lives, and the way back.

/// The places it lives, under the properties.
struct DetailLinks: View {
    var links: [QuickLink]
    /// No line above, with no properties to part from.
    var divided = true

    var body: some View {
        if !links.isEmpty {
            if divided { Hairline().padding(.vertical, 12) }
            ForEach(links) { link in
                Link(destination: SourceLinks.destination(for: link.url, source: link.source)) {
                    HStack(spacing: 8) {
                        SourceLogo(source: link.source, size: 14)
                        Text(link.label).lineLimit(1).truncationMode(.middle)
                    }
                    .font(BrandFont.sized(13)).foregroundStyle(Theme.primary).frame(maxWidth: .infinity, minHeight: 30, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(link.url.absoluteString)
                .accessibilityLabel("\(TaskSource.name(link.source)): \(link.label)")
            }
        }
    }
}

#if os(macOS)
/// The header of a project's or client's page: back, then the page's actions.
struct MacDetailHeader<Trailing: View>: View {
    var back: String
    @ViewBuilder var trailing: Trailing
    @Environment(AppRouter.self) private var router

    var body: some View {
        MacHeader {
            HeaderBackButton(label: back) { if !router.path.isEmpty { router.path.removeLast() } }
        } centre: {
        } trailing: {
            trailing
        }
        Hairline()
    }
}
#endif

extension AppRouter {
    /// What the page under this one is called, for the way back to it.
    func backName(client: String? = nil) -> String {
        if path.count > 1 {
            if case .client = path[path.count - 2] { return client ?? "Back" }
            return "Back"
        }
        switch route {
        case .projects: return "Projects"
        case .clients: return "Clients"
        default: return "Back"
        }
    }
}
