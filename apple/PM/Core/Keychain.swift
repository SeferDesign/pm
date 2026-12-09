import Foundation
import Security

/// Keeps the sign-in in the Keychain (never in UserDefaults): OAuth tokens, or an API key from an older version of the app.
nonisolated enum Keychain {
    private static let service = "com.seferdesign.pm"
    private static let keyAccount = "api-key"
    private static let tokensAccount = "oauth-tokens"

    private static func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    private static func read(_ account: String) -> Data? {
        var request = query(account)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    private static func save(_ data: Data, account: String) -> Bool {
        delete(account)
        var item = query(account)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    private static func delete(_ account: String) {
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
