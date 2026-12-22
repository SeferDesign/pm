import Foundation

/// Whether this is the test build (`make install-mac TEST_ENV=1`, see docs/apple.md): a separate app, "PM Test", with its own bundle id,
/// sign-in and saved settings, that talks to the local stack (`npm run restart`, http://127.0.0.1:9101) and never to the live server. The
/// build says so in its Info.plist (`PMEnvironment`).
nonisolated enum AppEnvironment {
    static let isTest: Bool = isTest(Bundle.main.object(forInfoDictionaryKey: "PMEnvironment") as? String)

    static func isTest(_ value: String?) -> Bool { value == "test" }

    /// Whether the app is only here to host the unit tests (`make test`, or Test in Xcode). It then stays off the screen (no window, menu
    /// bar icon or global shortcut) and off the live server: it shares the installed app's bundle id, and so its settings and sign-in.
    static let isUnitTest: Bool = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
}
