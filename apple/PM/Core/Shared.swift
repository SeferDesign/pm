import Foundation

/// The one session and router, shared by the main window and the launcher.
enum Shared {
    static let session = AppSession()
    static let router = AppRouter()
}
