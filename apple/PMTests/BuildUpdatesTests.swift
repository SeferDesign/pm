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
        await updates.check(tailnet: true) { _ in Data() }
        #expect(updates.available == nil && updates.problem == nil)

        updates.address = "https://example.com"
        await updates.check(tailnet: true) { _ in Data() }
        #expect(updates.problem != nil)

        updates.address = "https://my-mac.my-tailnet.ts.net:38443"
        await updates.check(tailnet: true) { url in
            #expect(url.absoluteString == "https://my-mac.my-tailnet.ts.net:38443/latest.json")
            return Data(#"{"version":"2026.12.118","build":"99999999999","built_at":"2026-12-14T12:53:00Z"}"#.utf8)
        }
        #expect(updates.available?.build == "99999999999")
        #expect(updates.problem == nil)

        await updates.check(tailnet: true) { _ in Data(#"{"version":"x","build":"1"}"#.utf8) }
        #expect(updates.available == nil && updates.upToDate)

        await updates.check(tailnet: true) { _ in throw URLError(.timedOut) }
        #expect(updates.available == nil && updates.problem != nil)
        await updates.check(tailnet: false) { _ in Data() }
        #expect(updates.available == nil && updates.problem?.contains("Tailscale is off") == true && !updates.tailnetActive)
        UserDefaults.standard.removeObject(forKey: "macBuildAddress")
        UserDefaults.standard.removeObject(forKey: "macBuildLearnedAddress")
    }

    @Test @MainActor func theServersAddressFillsInOnceAndIsNotForcedAgain() {
        let defaults = UserDefaults.standard
        defaults.removeObject(forKey: "macBuildLearnedAddress")
        let updates = BuildUpdates()
        updates.address = ""
        updates.learn(nil)
        updates.learn("https://example.com")
        #expect(updates.address.isEmpty)
        updates.learn("https://my-mac.my-tailnet.ts.net:38443")
        #expect(updates.address == "https://my-mac.my-tailnet.ts.net:38443")
        updates.address = "https://other.my-tailnet.ts.net:1"
        updates.learn("https://my-mac.my-tailnet.ts.net:38443")
        #expect(updates.address == "https://other.my-tailnet.ts.net:1", "what was typed stays until the server says something new")
        updates.learn("https://my-mac.my-tailnet.ts.net:38444")
        #expect(updates.address == "https://my-mac.my-tailnet.ts.net:38444")
        defaults.removeObject(forKey: "macBuildAddress")
        defaults.removeObject(forKey: "macBuildLearnedAddress")
    }

    @Test func tailscalesAddressesAreTheOnesFrom100_64To100_127() {
        func number(_ a: UInt32, _ b: UInt32, _ c: UInt32, _ d: UInt32) -> UInt32 { a << 24 | b << 16 | c << 8 | d }
        #expect(TailnetStatus.isTailnetAddress(number(100, 82, 246, 100)))
        #expect(TailnetStatus.isTailnetAddress(number(100, 64, 0, 1)))
        #expect(TailnetStatus.isTailnetAddress(number(100, 127, 255, 254)))
        #expect(!TailnetStatus.isTailnetAddress(number(100, 63, 255, 255)))
        #expect(!TailnetStatus.isTailnetAddress(number(100, 128, 0, 1)))
        #expect(!TailnetStatus.isTailnetAddress(number(192, 168, 4, 20)))
        #expect(!TailnetStatus.isTailnetAddress(number(10, 0, 0, 1)))
    }

    @Test @MainActor func theInstallIsAnnouncedWhenTheMacHandsOutTheBuild() async throws {
        let origin = try #require(MacBuildAddress.origin("https://my-mac.my-tailnet.ts.net:38443"))
        var counts = [3, 3, 4]
        let fetch: (URL) async throws -> Data = { url in
            #expect(url.lastPathComponent == "status.json")
            return Data(#"{"ipa_downloads":\#(counts.count > 1 ? counts.removeFirst() : counts[0])}"#.utf8)
        }
        var said: [Banner] = []
        let started = await BuildUpdates().watchInstall(origin: origin, build: MacBuild(version: "x", build: "2612141534"), fetch: fetch, pause: .milliseconds(1), attempts: 5) { said.append($0) }
        #expect(started)
        #expect(said.count == 1 && said[0].kind == .progress && said[0].text.contains("build 2612141534") && said[0].text.contains("PM closes itself"))

        // A Cancel (no download) says nothing, and neither does a Mac that cannot be asked.
        said = []
        let quiet = await BuildUpdates().watchInstall(origin: origin, build: nil, fetch: { _ in Data(#"{"ipa_downloads":3}"#.utf8) }, pause: .milliseconds(1), attempts: 3) { said.append($0) }
        #expect(!quiet && said.isEmpty)
        let away = await BuildUpdates().watchInstall(origin: origin, build: nil, fetch: { _ in throw URLError(.timedOut) }, pause: .milliseconds(1), attempts: 3) { said.append($0) }
        #expect(!away && said.isEmpty)
    }

    @Test func aNewBuildSaysItUpdatedOnItsFirstLaunch() {
        #expect(BuildUpdates.updatedText(running: "2612141534", last: "2612141527", version: "dev-4c91f14") == "Updated to dev-4c91f14 (build 2612141534).")
        #expect(BuildUpdates.updatedText(running: "2612141534", last: nil, version: "dev") == nil, "the first launch ever")
        #expect(BuildUpdates.updatedText(running: "2612141534", last: "2612141534", version: "dev") == nil, "the same build again")
        #expect(BuildUpdates.updatedText(running: "1", last: "2612141527", version: "dev") == nil, "an Xcode build")
    }
}
