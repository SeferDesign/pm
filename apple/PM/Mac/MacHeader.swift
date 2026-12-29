import SwiftUI
import SeferBrand
import SeferUI

extension EnvironmentValues {
    /// A page pushed onto a stack: the Mac's header draws the way back.
    @Entry var pagePushed = false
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

    var body: some View {
        PageHeader {
            leading
        } centre: {
            centre
        } trailing: {
            trailing
        }
        // Room over the title: down into the margin the brand leaves under the row, so what is below stays where it is. The window's
        // buttons stay at the top.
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
    static let stripWidth: CGFloat = 80
}

/// With the sidebar away, a strip of the window's chrome stays in its place for the window's buttons, so they never lie over the
/// page, with the button that brings the sidebar back under them.
private struct SidebarStrip: ViewModifier {
    var hidden: Bool

    func body(content: Content) -> some View {
        content
            .padding(.leading, hidden ? MacSidebar.stripWidth : 0)
            .overlay(alignment: .topLeading) {
                if hidden {
                    // ⌘B does the same.
                    Button { UserDefaults.standard.set(false, forKey: MacSidebar.hiddenKey) } label: { HeaderIcon("panel-left") }
                        .buttonStyle(.hoverIcon).help("Show sidebar (⌘B)").accessibilityLabel("Show sidebar")
                        // Centred between the window's edge and the sheet.
                        .frame(width: MacSidebar.stripWidth + BrandLayout.sheetInset)
                        .padding(.top, PageHeaderMetrics.height)
                }
            }
    }
}

extension View {
    func sidebarStrip(hidden: Bool) -> some View { modifier(SidebarStrip(hidden: hidden)) }
}
#else
extension View {
    /// The iPad's side column of a note has no window buttons to keep clear of.
    func headerRow() -> some View { frame(height: 52).padding(.bottom, BrandLayout.sheetInset) }
}
#endif
