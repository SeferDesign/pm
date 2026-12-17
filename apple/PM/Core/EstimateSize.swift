import Foundation

/// The sizes a task can be given as its estimate, with the minutes the planner books for each (keep in step with the web app's
/// `estimateSizes`). A length that is none of these (the planner's own, or a source's) is no size.
nonisolated enum EstimateSize: CaseIterable, Sendable {
    case xs, s, m, l, xl

    var title: String {
        switch self {
        case .xs: "XS"
        case .s: "S"
        case .m: "M"
        case .l: "L"
        case .xl: "XL"
        }
    }

    var minutes: Int {
        switch self {
        case .xs: 15
        case .s: 45
        case .m: 60
        case .l: 120
        case .xl: 240
        }
    }

    /// The size a number of minutes is, or nil for any other length.
    static func of(_ minutes: Int?) -> EstimateSize? { allCases.first { $0.minutes == minutes } }
}
