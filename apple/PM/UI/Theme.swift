import SwiftUI
import SeferBrand

/// pm's look is Sefer Design Co.'s (`SeferBrand`, from github.com/SeferDesign/brand): calm and roomy, set in SF Pro, one deep teal accent.
/// Nothing is defined here: every color is a role of `BrandTheme.pm`, and type and layout are `BrandFont` and `BrandLayout`. These names
/// are the ones the views already use, so a screen says `Theme.secondary` where the brand says `mutedForeground`. A color, size or
/// radius is changed in the brand's tokens, never here (see its guidelines/design.md).
enum Theme {
    private static let pm = BrandTheme.pm

    /// Deep teal, and a lighter one on the dark canvas.
    static let accent = pm.primary
    /// A wash of the accent: the open task's row, the block you are in.
    static let accentSoft = pm.accentSoft
    /// Text and marks drawn on the accent.
    static let onAccent = pm.primaryForeground

    static let canvas = pm.background
    static let sidebar = pm.sidebar
    /// The window around the inset page: its toolbar and sidebar.
    static let chrome = pm.chrome
    static let raised = pm.raised
    static let hover = pm.hover
    static let selected = pm.selected
    /// The edge of a floating window (the launcher, New task): a little firmer than a divider, so the card stands out from whatever is behind it.
    static let windowEdge = pm.windowEdge
    static let divider = pm.divider
    /// A shadow's color, at the view's own opacity.
    static let shadow = pm.shadow
    /// Dims what is behind an overlay, and backs a picture; and what is drawn on it.
    static let scrim = pm.scrim
    static let onScrim = pm.scrimForeground
    /// The label color: text on the page.
    static let primary = pm.foreground
    static let secondary = pm.mutedForeground
    static let tertiary = pm.subtleForeground

    /// In progress is amber ("first light"); danger is only for what needs you or is late.
    static let inProgress = pm.inProgress
    /// The recommended choice of a decision card (SDC-335).
    static let info = pm.info
    static let infoSoft = pm.infoSoft
    static let done = accent
    static let danger = pm.danger
    static let success = pm.success

    /// 1 on the Mac, 1.1 on iPhone and iPad: sizes drawn beside the text grow with it.
    static let scale = BrandFont.scale
    static let body = BrandFont.body
    static let input = BrandFont.input
    /// A task's title in a list: a touch heavier than the text around it.
    static let rowTitle = BrandFont.rowTitle
    static let small = BrandFont.small
    static let tiny = BrandFont.tiny
    static let title = BrandFont.title
    static let heading = BrandFont.heading
    static let mono = BrandFont.mono
    /// One task, one line, and what a row of a list, the sidebar or a group's header stands at least as tall as: the Mac's pointer is exact, but a finger
    /// needs 44 pt.
    static let rowHeight = BrandLayout.rowHeight
    static let touchHeight = BrandLayout.touchHeight
    static let headerHeight = BrandLayout.headerHeight
    /// A group of rows is a card: how far a row is set in from its sides, the card from the page's edges, and one card from the next.
    static let rowInset = BrandLayout.rowInset
    static let listInset = BrandLayout.listInset
    static let listGap = BrandLayout.listGap
    /// Corners: a card or panel, something set in a card, a row or a button.
    static let radius = BrandLayout.radius
    static let radiusMedium = BrandLayout.radiusMedium
    static let radiusSmall = BrandLayout.radiusSmall
}
