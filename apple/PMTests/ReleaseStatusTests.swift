import Foundation
import Testing
@testable import PM

/// Whether this build is the newest release (the sidebar's "Update available", Settings → About and the launcher).
struct ReleaseStatusTests {
    private func release(_ version: String) -> LatestRelease {
        LatestRelease(version: version, url: "https://github.com/example/pm/releases/tag/\(version)", publishedAt: nil)
    }

    @Test func aBuildIsBehindOnlyWhenANewerNumberedReleaseIsOut() {
        #expect(BuildStatus.of(running: "2026.12.090", latest: release("2026.12.092")) == .behind(release("2026.12.092")))
        #expect(BuildStatus.of(running: "2026.11.999", latest: release("2026.12.001")) == .behind(release("2026.12.001")))
        #expect(BuildStatus.of(running: "2026.12.092", latest: release("2026.12.092")) == .current)
        #expect(BuildStatus.of(running: "2026.12.093", latest: release("2026.12.092")) == .current)
        #expect(BuildStatus.of(running: "2027.01.001", latest: release("2026.12.092")) == .current)
    }

    @Test func aDevelopmentBuildIsItsOwnKindAndCanInstallTheNewestRelease() {
        #expect(BuildStatus.of(running: "dev", latest: release("2026.12.092")) == .development(release("2026.12.092")))
        #expect(BuildStatus.of(running: "dev-1a2b3c4", latest: release("2026.12.092")) == .development(release("2026.12.092")))
        #expect(BuildStatus.of(running: "dev-1a2b3c4", latest: nil) == .development(nil))
        #expect(BuildStatus.of(running: "dev-1a2b3c4", latest: release("v2")) == .development(nil))
        let dev = BuildStatus.development(release("2026.12.092"))
        #expect(dev.installable == release("2026.12.092") && dev.isDevelopment)
        // Not "out of date": that is for a release that is behind.
        #expect(dev.latest == nil)
        #expect(BuildStatus.behind(release("2026.12.092")).installable == release("2026.12.092") && !BuildStatus.behind(release("2026.12.092")).isDevelopment)
    }

    @Test func aServerThatDoesNotSayHasNothingToCompare() {
        #expect(BuildStatus.of(running: "2026.12.090", latest: nil) == .unknown)
        #expect(BuildStatus.of(running: "2026.12.090", latest: release("v2")) == .unknown)
        #expect(BuildStatus.of(running: "2026.12.090.1", latest: release("2026.12.092")) == .unknown)
        #expect(BuildStatus.unknown.latest == nil && BuildStatus.current.latest == nil)
        #expect(BuildStatus.unknown.installable == nil && BuildStatus.current.installable == nil)
    }

    @Test func aClickOnTheBuildNumberSaysWhatTheCheckFound() {
        let behind = BuildStatus.checkResult(running: "2026.12.090", latest: release("2026.12.092"), ok: true)
        #expect(behind.kind == .success && behind.text == "Update available: 2026.12.092. You have 2026.12.090.")
        let current = BuildStatus.checkResult(running: "2026.12.092", latest: release("2026.12.092"), ok: true)
        #expect(current.kind == .success && current.text == "You have the newest release, 2026.12.092.")
        let dev = BuildStatus.checkResult(running: "dev-1a2b3c4", latest: release("2026.12.092"), ok: true)
        #expect(dev.kind == .success && dev.text.hasPrefix("The newest release is 2026.12.092."))
        // GitHub could not be read: said as a failure, with nothing claimed about the build.
        let unread = BuildStatus.checkResult(running: "2026.12.092", latest: nil, ok: false)
        #expect(unread.kind == .failure && unread.text.contains("Could not read"))
        #expect(BuildStatus.checkResult(running: "2026.12.092", latest: nil, ok: true).text == "The server does not say which release is newest.")
    }

    @Test func theCheckDecodesWhatTheServerSays() throws {
        let json = #"{"latest_release":{"version":"2026.12.092","url":"https://github.com/example/pm/releases/tag/2026.12.092","published_at":null},"ok":true}"#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let check = try decoder.decode(ReleaseCheck.self, from: Data(json.utf8))
        #expect(check.latestRelease?.version == "2026.12.092" && check.ok == true)
    }

    @Test func theSidebarNamesTheKindOfBuild() {
        #expect(BuildStatus.label("2026.12.092") == "Release 2026.12.092")
        #expect(BuildStatus.label("dev-1a2b3c4") == "Dev build 1a2b3c4")
        #expect(BuildStatus.label("dev") == "Dev build")
        #expect(BuildStatus.label("dev-1a2b3c4", branch: "sdc-254-test") == "Dev build 1a2b3c4 · sdc-254-test")
        #expect(BuildStatus.label("2026.12.092", branch: "main") == "Release 2026.12.092", "a release never shows a branch")
    }

    @Test func thePulseCarriesTheNewestReleaseAndOnlyAHttpsLinkOpens() throws {
        let json = #"{"version":"run.0","api_level":1,"min_client_level":1,"latest_release":{"version":"2026.12.092","url":"https://github.com/example/pm/releases/tag/2026.12.092","published_at":"2026-12-13T17:11:58Z"}}"#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let pulse = try decoder.decode(Pulse.self, from: Data(json.utf8))
        #expect(pulse.latestRelease?.version == "2026.12.092" && pulse.latestRelease?.link != nil)
        #expect(LatestRelease(version: "2026.12.092", url: "file:///etc/passwd", publishedAt: nil).link == nil)
    }
}
