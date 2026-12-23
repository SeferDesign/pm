import SwiftUI
import SeferUI
import SeferBrand

/// A project's or client's places at their sources, each with its source's logo and a link: a repository opens at GitHub, a ClickUp
/// or Linear place in that app when it is installed (as a task's "Open in" does). Wraps onto new lines on a narrow screen.
struct QuickLinksRow<Lead: View>: View {
    var links: [QuickLink]
    /// Shown first, before the sources: a client's name that opens the client.
    @ViewBuilder var lead: Lead

    var body: some View {
        FlowLayout(spacing: 6) {
            lead
            ForEach(links) { link in QuickLinkChip(link: link) }
        }
        .padding(.horizontal, 20).padding(.bottom, 10)
    }
}

extension QuickLinksRow where Lead == EmptyView {
    init(links: [QuickLink]) { self.init(links: links) { EmptyView() } }
}

private struct QuickLinkChip: View {
    var link: QuickLink
    @State private var hovering = false

    var body: some View {
        Link(destination: SourceLinks.destination(for: link.url, source: link.source)) {
            HStack(spacing: 6) {
                SourceLogo(source: link.source, size: 13)
                Text(link.label).font(Theme.small).foregroundStyle(Theme.primary).lineLimit(1)
            }
            .padding(.horizontal, 8).frame(minHeight: 26)
            .background(hovering ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: Theme.radiusSmall))
            .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(link.label)
        .accessibilityLabel("\(TaskSource.name(link.source)): \(link.label)")
    }
}

/// A project's client, beside its source links: its color and name, which open the client.
struct ClientLinkChip: View {
    var project: Project
    var open: (String) -> Void

    var body: some View {
        if let name = project.clientName, let slug = project.clientSlug {
            Button { open(slug) } label: {
                HStack(spacing: 6) {
                    Circle().fill(Color(hex: project.clientColor) ?? Theme.tertiary).frame(width: 8, height: 8)
                    Text(name).font(Theme.small).foregroundStyle(Theme.primary).lineLimit(1)
                }
                .padding(.horizontal, 8).frame(minHeight: 26)
                .overlay(RoundedRectangle(cornerRadius: Theme.radiusSmall).strokeBorder(Theme.divider, lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(.hover).help("Open \(name)").accessibilityLabel("Client: \(name)")
        }
    }
}
