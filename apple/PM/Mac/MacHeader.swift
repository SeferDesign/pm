import SwiftUI
import SeferBrand
import SeferUI

extension EnvironmentValues {
    /// A page pushed onto a stack: the Mac's header draws the way back.
    @Entry var pagePushed = false
    /// Whether the Mac's sidebar is shown. With it away, the header makes room for the window's buttons.
    @Entry var sidebarShown = true
}

#if os(macOS)
/// The brand's `PageHeader`, wired to pm's sidebar: at the top of the page's sheet in place of the system toolbar (see `WindowButtons`).
struct MacHeader<Leading: View, Centre: View, Trailing: View>: View {
    @ViewBuilder var leading: Leading
    @ViewBuilder var centre: Centre
    @ViewBuilder var trailing: Trailing
    @Environment(\.sidebarShown) private var sidebarShown

    var body: some View {
        // ⌘B does the same as the button.
        PageHeader(showSidebar: sidebarShown ? nil : { UserDefaults.standard.set(false, forKey: MacSidebar.hiddenKey) }) {
            leading
        } centre: {
            centre
        } trailing: {
            trailing
        }
    }
}

struct MacNewTaskButton: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        Button { router.startNewTask() } label: { HeaderIcon("plus") }
            .buttonStyle(.hoverIcon)
            .help("New task (\(ShortcutSettings.shared.shortcut(.newTaskInApp)?.display ?? "no shortcut"))")
            .accessibilityLabel("New task")
    }
}

enum MacSidebar {
    static let hiddenKey = "sidebarHidden"
    static let paneWidthKey = "paneWidth"
}
#endif
