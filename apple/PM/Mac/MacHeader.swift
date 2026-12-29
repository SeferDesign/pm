import SwiftUI
import SeferBrand
import SeferUI

extension EnvironmentValues {
    /// A page pushed onto a stack: the Mac's header draws the way back.
    @Entry var pagePushed = false
}

#if os(macOS)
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
