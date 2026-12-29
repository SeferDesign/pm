import SwiftUI
import SeferBrand
import SeferUI

extension EnvironmentValues {
    /// A page pushed onto a stack: the Mac's header draws the way back.
    @Entry var pagePushed = false
    /// Whether the Mac's sidebar is shown. With it away, the header makes room for the window's buttons.
    @Entry var sidebarShown = true
    /// How far a header row sits under the brand's place for it, the line of the window's buttons: the room over a title. None with
    /// the sidebar away, when the buttons lie over the sheet, beside the title.
    var headerDrop: CGFloat { sidebarShown ? BrandLayout.sheetInset : 0 }
}

#if os(macOS)
/// A header row the app draws itself, in line with `MacHeader`: it takes the same room, over and under.
private struct HeaderRow: ViewModifier {
    @Environment(\.headerDrop) private var drop

    func body(content: Content) -> some View {
        content.frame(height: PageHeaderMetrics.height).padding(.top, drop).padding(.bottom, BrandLayout.sheetInset - drop)
    }
}

/// The same for a pane's header, which lies over the top of the pane's content and takes only its own height.
private struct PaneHeaderRow: ViewModifier {
    @Environment(\.headerDrop) private var drop

    func body(content: Content) -> some View {
        content.frame(height: PageHeaderMetrics.height).offset(y: drop - BrandLayout.sheetInset)
    }
}

extension View {
    func headerRow() -> some View { modifier(HeaderRow()) }
    func paneHeaderRow() -> some View { modifier(PaneHeaderRow()) }
}

/// The brand's `PageHeader`, wired to pm's sidebar: at the top of the page's sheet in place of the system toolbar (see `WindowButtons`).
struct MacHeader<Leading: View, Centre: View, Trailing: View>: View {
    @ViewBuilder var leading: Leading
    @ViewBuilder var centre: Centre
    @ViewBuilder var trailing: Trailing
    @Environment(\.sidebarShown) private var sidebarShown
    @Environment(\.headerDrop) private var drop

    var body: some View {
        // ⌘B does the same as the button.
        PageHeader(showSidebar: sidebarShown ? nil : { UserDefaults.standard.set(false, forKey: MacSidebar.hiddenKey) }) {
            leading
        } centre: {
            centre
        } trailing: {
            trailing
        }
        // Down into the margin the brand leaves under the row, so what is below the header stays where it is.
        .padding(.top, drop).padding(.bottom, -drop)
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
