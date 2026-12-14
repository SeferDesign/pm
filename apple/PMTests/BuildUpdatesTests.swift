import Foundation
import Testing
@testable import PM

/// Builds sent from the Mac over Tailscale (SDC-125): the addresses that are trusted, and when a build is newer.
struct BuildUpdatesTests {
    @Test func onlyTailnetAddressesAreTrusted() {
        #expect(MacBuildAddress.origin("https://my-mac.my-tailnet.ts.net:38443")?.absoluteString == "https://my-mac.my-tailnet.ts.net:38443")
        #expect(MacBuildAddress.origin("  my-mac.my-tailnet.ts.net:38443/index.html ")?.absoluteString == "https://my-mac.my-tailnet.ts.net:38443")
        #expect(MacBuildAddress.origin("http://my-mac.my-tailnet.ts.net") == nil)
        #expect(MacBuildAddress.origin("https://example.com") == nil)
        #expect(MacBuildAddress.origin("https://my-mac.ts.net.example.com") == nil)
        #expect(MacBuildAddress.origin("https://user:pw@my-mac.ts.net") == nil)
        #expect(MacBuildAddress.origin(".ts.net") == nil)
        #expect(MacBuildAddress.origin("") == nil)
    }

    @Test func aPushCarriesTheInstallLinkAndTheAppReadsItBack() throws {
        let origin = try #require(MacBuildAddress.origin("https://my-mac.my-tailnet.ts.net:38443"))
        let link = try #require(MacBuildAddress.installLink(origin))
        #expect(link.absoluteString == "itms-services://?action=download-manifest&url=https://my-mac.my-tailnet.ts.net:38443/manifest.plist")
        #expect(NotificationLink.target(link.absoluteString) == .install(origin))
        // Anything else that installs apps, or that is not on the tailnet, is not followed.
        #expect(NotificationLink.target("itms-services://?action=download-manifest&url=https://example.com/manifest.plist") == nil)
        #expect(NotificationLink.target("itms-services://?action=download-manifest&url=https://a.ts.net/other.plist") == nil)
        #expect(NotificationLink.target("itms-services://?action=purchase&url=https://a.ts.net/manifest.plist") == nil)
    }

    @Test func aBiggerBuildNumberIsNewer() {
        #expect(MacBuildAddress.isNewer("2612141253", than: "2612141200"))
        #expect(!MacBuildAddress.isNewer("2612141253", than: "2612141253"))
        #expect(MacBuildAddress.isNewer("2612141253", than: "1"))
        #expect(MacBuildAddress.isNewer("2612141253", than: "dev"))
        #expect(!MacBuildAddress.isNewer("later", than: "1"))
    }

    @Test @MainActor func askingTheMacFindsANewerBuildOrSaysWhyNot() async {
        let updates = BuildUpdates()
        updates.address = ""
        await updates.check { _ in Data() }
        #expect(updates.available == nil && updates.problem == nil)

        updates.address = "https://example.com"
        await updates.check { _ in Data() }
        #expect(updates.problem != nil)

        updates.address = "https://my-mac.my-tailnet.ts.net:38443"
        await updates.check { url in
            #expect(url.absoluteString == "https://my-mac.my-tailnet.ts.net:38443/latest.json")
            return Data(#"{"version":"2026.12.118","build":"99999999999","built_at":"2026-12-14T12:53:00Z"}"#.utf8)
        }
        #expect(updates.available?.build == "99999999999")
        #expect(updates.problem == nil)

        await updates.check { _ in Data(#"{"version":"x","build":"1"}"#.utf8) }
        #expect(updates.available == nil && updates.upToDate)

        await updates.check { _ in throw URLError(.timedOut) }
        #expect(updates.available == nil && updates.problem != nil)
        UserDefaults.standard.removeObject(forKey: "macBuildAddress")
    }
}
