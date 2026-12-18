import Foundation

/// Whether this is the test build (`make install-mac TEST_ENV=1`, see docs/apple.md): a separate app, "PM Test", with its own bundle id,
/// sign-in and saved settings, that talks to the local stack (`npm run restart`, http://127.0.0.1:9101) and never to the live server. The
/// build says so in its Info.plist (`PMEnvironment`).
nonisolated enum AppEnvironment {
    static let isTest: Bool = isTest(Bundle.main.object(forInfoDictionaryKey: "PMEnvironment") as? String)

    static func isTest(_ value: String?) -> Bool { value == "test" }
}
