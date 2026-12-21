import SwiftUI
import SeferUI

/// What the app keeps of the brand's arrival motion (`SeferUI`: `reveal`, `pressFeel`, `pop`; timings are `BrandMotion`): whether the first page has
/// arrived yet. Only the first page stages its lanes; every later page just appears, so moving about never feels slow.
enum Motion {
    /// Rows beyond the first screenful just appear: nobody sees them arrive, and a long page should not take a second to finish.
    static let staggered = 10

    /// Whether a page has already arrived with its lanes staged since the app opened.
    @MainActor static var hasArrived = false
}
