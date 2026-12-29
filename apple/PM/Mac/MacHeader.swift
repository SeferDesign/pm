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
extension View {
    /// A header row the app draws itself, in line with `MacHeader`.
    func headerRow() -> some View { frame(height: PageHeaderMetrics.height).padding(.top, BrandLayout.sheetInset) }
}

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
        // Room over the title: down into the margin the brand leaves under the row, so what is below stays where it is. The window's
        // buttons stay at the top, also with the sidebar away.
        .padding(.top, BrandLayout.sheetInset).padding(.bottom, -BrandLayout.sheetInset)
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
#else
extension View {
    /// The iPad's side column of a note has no window buttons to keep clear of.
    func headerRow() -> some View { frame(height: 52).padding(.bottom, BrandLayout.sheetInset) }
}
#endif
