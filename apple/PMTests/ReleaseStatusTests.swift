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

    @Test func aDevelopmentBuildOrAServerThatDoesNotSayHasNothingToCompare() {
        #expect(BuildStatus.of(running: "dev", latest: release("2026.12.092")) == .unknown)
        #expect(BuildStatus.of(running: "dev-1a2b3c4", latest: release("2026.12.092")) == .unknown)
        #expect(BuildStatus.of(running: "2026.12.090", latest: nil) == .unknown)
        #expect(BuildStatus.of(running: "2026.12.090", latest: release("v2")) == .unknown)
        #expect(BuildStatus.of(running: "2026.12.090.1", latest: release("2026.12.092")) == .unknown)
        #expect(BuildStatus.unknown.latest == nil && BuildStatus.current.latest == nil)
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
