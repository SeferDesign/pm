import Foundation

/// Whether this is the test build (`make install-mac TEST_ENV=1`, see docs/apple.md): a separate app, "PM Test", with its own bundle id,
/// sign-in and saved settings, that talks to the test API (`npm run local -- testenv start`) and never to the live one. The build says so
/// in its Info.plist (`PMEnvironment`).
nonisolated enum AppEnvironment {
    static let isTest: Bool = isTest(Bundle.main.object(forInfoDictionaryKey: "PMEnvironment") as? String)

    static func isTest(_ value: String?) -> Bool { value == "test" }

    /// The token the test build starts with (the test API's own, `PM_DEFAULT_TOKEN` in the build), else nil.
    static var defaultToken: String? {
        (Bundle.main.object(forInfoDictionaryKey: "PMDefaultToken") as? String).flatMap { $0.isEmpty ? nil : $0 }
    }
}
