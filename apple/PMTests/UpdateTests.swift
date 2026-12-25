import Foundation
import SDCUpdate
import Testing
@testable import PM

/// "Update available" installs from pm's repository through pm agent (docs/apple.md): what the agent's answer means, and where the repository is read from.
struct UpdateTests {
    private func state(_ json: String) throws -> LaunchState {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(LaunchState.self, from: Data(json.utf8))
    }

    @Test func anUpdateIsFollowedUntilTheAgentEndsIt() throws {
        #expect(AppSession.end(of: try state(#"{"status":"running"}"#)) == nil)
        #expect(AppSession.end(of: try state(#"{"status":"queued"}"#)) == nil)
        #expect(AppSession.end(of: try state(#"{"status":"done","message":"Updated pm and installed it on this Mac","output":{"state":"installed"}}"#))
            == .ended(true, "Updated pm and installed it on this Mac"))
        #expect(AppSession.end(of: try state(#"{"status":"failed","message":"make: *** [install-mac] Error 2"}"#)) == .ended(false, "make: *** [install-mac] Error 2"))
        #expect(AppSession.end(of: try state(#"{"status":"expired"}"#)) == .ended(false, "The Mac helper did not pick the update up. Is it running?"))
    }

    @Test func aRepositoryOnAnotherBranchAsksBeforeSwitchingToMain() throws {
        let asked = try state(#"{"status":"done","message":"The repository is on feature, not main","output":{"state":"needs_switch","branch":"feature"}}"#)
        #expect(AppSession.end(of: asked) == .switchFrom("feature"))
        // An answer without a branch still asks.
        #expect(AppSession.end(of: try state(#"{"status":"done","output":{"state":"needs_switch"}}"#)) == .switchFrom("another branch"))
    }

    @Test func aLaunchWhoseOutputIsSomethingElseStillReads() throws {
        #expect(AppSession.end(of: try state(#"{"status":"done","message":"Updated.","output":"text"}"#)) == .ended(true, "Updated."))
        #expect(try state(#"{"status":"done","output":{"status":"completed","reply":"hi"}}"#).output?.reply == "hi")
    }

    @Test func theProgressBarShowsTheLastStepTheAgentSaid() throws {
        let running = try state(#"{"status":"running","progress":[{"at":"x","text":"Pulling main…","fraction":0.02},{"at":"x","text":"Building PM…","fraction":0.4}]}"#)
        #expect(AppSession.step(of: running) == UpdateProgress(fraction: 0.4, text: "Building PM…"))
        // Nothing said yet, and lines without a fraction (another kind of launch), leave the bar as it is.
        #expect(AppSession.step(of: try state(#"{"status":"running","progress":null}"#)) == nil)
        #expect(AppSession.step(of: try state(#"{"status":"running","progress":[{"text":"Searching the web"}]}"#)) == nil)
    }

    @Test func theRepositoryIsASavedFolderOrNone() {
        #expect(AppSession.repoPath("/Users/you/sites/pm") == "/Users/you/sites/pm")
        #expect(AppSession.repoPath("  ~/sites/pm ") == "~/sites/pm")
        #expect(AppSession.repoPath("") == nil && AppSession.repoPath("  ") == nil && AppSession.repoPath(nil) == nil)
    }

    @Test func theSettingCarriesTheRepositoryAndOnlyWhatChanged() throws {
        let settings = try state(#"{"status":"done"}"#)
        #expect(settings.status == "done")
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let read = try decoder.decode(AgentAppSetting.self, from: Data(#"{"agent_app":"t3","pm_repo":"/Users/you/sites/pm"}"#.utf8))
        #expect(read.pmRepo == "/Users/you/sites/pm")
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        #expect(String(decoding: try encoder.encode(AgentAppSetting(pmRepo: "")), as: UTF8.self) == #"{"pm_repo":""}"#)
    }
}
