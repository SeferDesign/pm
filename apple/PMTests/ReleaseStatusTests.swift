import Foundation
import SDCUpdate
import Testing
@testable import PM

/// What the server says about the newest release, and how this build names itself. Comparing the two is SDCUpdate's, tested there.
struct ReleaseStatusTests {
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
        #expect(BuildStatus.label("dev-1a2b3c4", branch: "sdc-254-test") == "Dev build 1a2b3c4 on sdc-254-test")
        #expect(BuildStatus.label("2026.12.092", branch: "main") == "Release 2026.12.092", "a release never shows a branch")
    }

    @Test func thePulseCarriesTheNewestReleaseAndOnlyAHttpsLinkOpens() throws {
        let json = #"{"version":"run.0","api_level":1,"min_client_level":1,"latest_release":{"version":"2026.12.092","url":"https://github.com/example/pm/releases/tag/2026.12.092","published_at":"2026-12-13T17:11:58Z"}}"#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let pulse = try decoder.decode(Pulse.self, from: Data(json.utf8))
        #expect(pulse.latestRelease?.version == "2026.12.092" && pulse.latestRelease?.release.link != nil)
        #expect(LatestRelease(version: "2026.12.092", url: "file:///etc/passwd", publishedAt: nil).release.link == nil)
    }
}
