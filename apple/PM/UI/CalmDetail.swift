import SwiftUI
import SeferUI
import SeferBrand

#if os(macOS)
/// The header of a project's or client's page: back, then the page's actions.
struct MacDetailHeader<Trailing: View>: View {
    var back: String
    /// The thing's name, after the way back.
    var title: String?
    @ViewBuilder var trailing: Trailing
    @Environment(AppRouter.self) private var router

    var body: some View {
        MacHeader {
            HeaderBackButton(label: back) { if !router.path.isEmpty { router.path.removeLast() } }
            if let title { Text(title).font(BrandFont.sized(17, weight: .semibold)).foregroundStyle(Theme.primary).lineLimit(1).accessibilityAddTraits(.isHeader) }
        } centre: {
        } trailing: {
            trailing
        }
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
