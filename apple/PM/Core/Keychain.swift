import Foundation
import Security

/// Keeps the sign-in in the Keychain (never in UserDefaults): OAuth tokens, or an API key from an older version of the app.
nonisolated enum Keychain {
    /// The test build keeps its own item, so signing in there never replaces the live app's.
    private static let service = AppEnvironment.isTest || AppEnvironment.isUnitTest ? "com.seferdesign.pm.test" : "com.seferdesign.pm"
    private static let keyAccount = "api-key"
    private static let tokensAccount = "oauth-tokens"

    private static func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    /// A Mac build with no team signature (`make run`, `make test`, an ad hoc install) has a different identity after every rebuild,
    /// so the Keychain asks for the login password each time it touches an item the signed app made. Those builds keep the sign-in
    /// in UserDefaults instead (under their own keys, never the installed app's Keychain item). Signed builds and iOS use the Keychain.
    nonisolated static let usesKeychain: Bool = {
        #if os(macOS)
        var code: SecCode?
        var staticCode: SecStaticCode?
        var info: CFDictionary?
        guard SecCodeCopySelf([], &code) == errSecSuccess, let code,
              SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode,
              SecCodeCopySigningInformation(staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
              let info = info as? [String: Any] else { return false }
        return info[kSecCodeInfoTeamIdentifier as String] != nil
        #else
        return true
        #endif
    }()

    private static func defaultsKey(_ account: String) -> String { "unsigned-build.\(service).\(account)" }

    private static func read(_ account: String) -> Data? {
        guard usesKeychain else { return UserDefaults.standard.data(forKey: defaultsKey(account)) }
        var request = query(account)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    private static func save(_ data: Data, account: String) -> Bool {
        guard usesKeychain else {
            UserDefaults.standard.set(data, forKey: defaultsKey(account))
            return true
        }
        // Changed in place, so a refresh token the server has just replaced is never lost between deleting the old item and adding the new one.
        let update = SecItemUpdate(query(account) as CFDictionary, [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock] as CFDictionary)
        if update == errSecSuccess { return true }
        var item = query(account)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    private static func delete(_ account: String) {
        guard usesKeychain else { return UserDefaults.standard.removeObject(forKey: defaultsKey(account)) }
        SecItemDelete(query(account) as CFDictionary)
    }

    static func readKey() -> String? {
        read(keyAccount).flatMap { String(data: $0, encoding: .utf8) }
    }

    @discardableResult
    static func saveKey(_ key: String) -> Bool { save(Data(key.utf8), account: keyAccount) }

    static func deleteKey() { delete(keyAccount) }

    static func readTokens() -> OAuthTokens? {
        read(tokensAccount).flatMap { try? decoder.decode(OAuthTokens.self, from: $0) }
    }

    @discardableResult
    static func saveTokens(_ tokens: OAuthTokens) -> Bool {
        guard let data = try? encoder.encode(tokens) else { return false }
        return save(data, account: tokensAccount)
    }

    static func deleteTokens() { delete(tokensAccount) }

    /// The tokens a refresh has since saved, when there are some for the same sign-in. A `Connection` keeps the tokens it was loaded
    /// with, so a client built from it later would otherwise start with a refresh token the server has already replaced.
    static func newer(_ tokens: OAuthTokens) -> OAuthTokens {
        guard let saved = readTokens(), saved.clientId == tokens.clientId, saved.expiresAt > tokens.expiresAt else { return tokens }
        return saved
    }

    private static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return encoder
    }()

    private static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }()
}
