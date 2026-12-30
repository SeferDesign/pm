import Foundation

extension PMTask {
    /// The client where space is tight: its abbreviation, else (from an older server) its name.
    nonisolated var clientShort: String? { clientAbbreviation ?? clientName }
}

extension Project {
    nonisolated var clientShort: String? { clientAbbreviation ?? clientName }
}
