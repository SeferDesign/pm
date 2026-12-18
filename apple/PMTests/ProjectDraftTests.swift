import Foundation
import Testing
@testable import PM

struct ProjectDraftTests {
    private func json(_ body: [String: JSONValue]) throws -> [String: Any] {
        let data = try JSONEncoder().encode(body)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test func aProjectNeedsANameAndANewOneNeedsAClient() {
        var draft = ProjectDraft(clientId: nil)
        #expect(!draft.isValid(creating: true))
        draft.name = "  Site  "
        #expect(!draft.isValid(creating: true))
        #expect(draft.isValid(creating: false))
        draft.clientId = 3
        #expect(draft.isValid(creating: true))
        draft.name = "   "
        #expect(!draft.isValid(creating: false))
    }

    @Test func theBodyTrimsBlanksToNullAndSendsEachPlaceByItsReference() throws {
        var draft = ProjectDraft(clientId: 7)
        draft.name = " Site Redesign "
        draft.repos = ["/Users/me/site", "  /Users/me/api ", ""]
        draft.githubRepos = ["acme/site", " acme/api "]
        draft.clickup = [ProjectPlace(reference: "901", title: "Backlog"), ProjectPlace(reference: "  space:123 "), ProjectPlace(reference: "https://app.clickup.com/1/v/li/2")]
        draft.linear = [ProjectPlace(reference: "team:ENG")]
        draft.jira = [ProjectPlace(reference: "WEB"), ProjectPlace(reference: " project:API ")]
        draft.bitbucketRepos = ["acme/site", " acme/api "]
        draft.githubAccountId = 3
        draft.jiraAccountId = nil
        draft.bitbucketAccountId = 5
        draft.pullRequest = .yes
        draft.assignedOnly = false
        let body = try json(draft.body(creating: true))
        #expect(body["name"] as? String == "Site Redesign")
        #expect(body["client_id"] as? Int == 7)
        #expect(body["github_repos"] as? [String] == ["acme/site", "acme/api"])
        #expect(body["repos"] as? [String] == ["/Users/me/site", "/Users/me/api"])
        #expect(body["clickup_targets"] as? [String] == ["901", "space:123", "https://app.clickup.com/1/v/li/2"])
        #expect(body["linear_targets"] as? [String] == ["team:ENG"])
        #expect(body["jira_targets"] as? [String] == ["WEB", "project:API"])
        #expect(body["bitbucket_repos"] as? [String] == ["acme/site", "acme/api"])
        #expect(body["bitbucket_account_id"] as? Int == 5)
        #expect(body["auto_pr"] as? Bool == true)
        #expect(body["auto_merge"] as? Bool == false)
        #expect(body["review_on_merge"] as? Bool == false)
        #expect(body["assigned_only"] as? Bool == false)
        // The account that reads each source goes back too: an id, or null for any account.
        #expect(body["github_account_id"] as? Int == 3)
        #expect(body["jira_account_id"] is NSNull)
        // Blank fields are sent as null, so clearing one on screen clears it on the server.
        #expect(body["description"] is NSNull)
        #expect(body["base_branch"] is NSNull)
        #expect(body["slug"] is NSNull)
    }

    @Test func followingTheClientIsNullAndEditingNeverSendsAClient() throws {
        var draft = ProjectDraft(clientId: 7)
        draft.name = "X"
        #expect(try json(draft.body(creating: false))["auto_pr"] is NSNull)
        #expect(try json(draft.body(creating: false))["client_id"] == nil)
        draft.pullRequest = .no
        #expect(try json(draft.body(creating: false))["auto_pr"] as? Bool == false)
        draft.autoMerge = true
        #expect(try json(draft.body(creating: false))["auto_merge"] as? Bool == true)
        draft.reviewOnMerge = true
        #expect(try json(draft.body(creating: false))["review_on_merge"] as? Bool == true)
    }

    @Test func finishingOnMergeIsOffByDefaultAndSentWhenSet() throws {
        var draft = ProjectDraft(clientId: 7)
        draft.name = "X"
        #expect(draft.finishOnMerge == false)
        #expect(try json(draft.body(creating: false))["finish_on_merge"] as? Bool == false)
        draft.autoMerge = true
        draft.finishOnMerge = true
        #expect(try json(draft.body(creating: false))["finish_on_merge"] as? Bool == true)
    }

    @Test func aProjectFromTheServerBecomesADraftAndBack() throws {
        let data = Data(##"""
        {"id":1,"slug":"meal-plans","name":"Meal Plans","status":"paused","description":"d","repo_path":"/p","repos":["/p","/q"],"client_id":4,"client_slug":"acme","client_name":"Acme",
         "github_repo":"acme/site","github_repos":["acme/site","acme/api"],"base_branch":"develop","instructions":"Be careful","agent_provider":"claudeAgent","agent_model":"m","agent_app":"codex","auto_pr":null,"assigned_only":false,
         "clickup_targets":[{"id":"9014","kind":"space","url":"https://app.clickup.com/1/v/o/s/9014","name":"Space"},{"id":"77","kind":"list","name":"Backlog"},{"id":"88","kind":"folder"}],
         "linear_targets":[{"id":"ENG","kind":"team","name":"Eng"},{"id":42,"kind":"project"}],
         "jira_targets":[{"id":"WEB","kind":"project","name":"Website","url":"https://acme.atlassian.net/browse/WEB"}],
         "bitbucket_repos":["acme/site"],"bitbucket_account_id":6}
        """##.utf8)
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let project = try decoder.decode(Project.self, from: data)
        let draft = ProjectDraft(project)
        #expect(draft.clientId == 4)
        #expect(draft.status == "paused")
        #expect(draft.repos == ["/p", "/q"])
        #expect(draft.githubRepos == ["acme/site", "acme/api"])
        #expect(draft.pullRequest == .client)
        #expect(!draft.assignedOnly)
        #expect(!draft.autoMerge)
        // The app the project's agents start in goes back as it came; empty follows Settings (sent as null).
        #expect(draft.agentApp == "codex")
        #expect(try json(draft.body(creating: false))["agent_app"] as? String == "codex")
        var following = draft
        following.agentApp = ""
        #expect(try json(following.body(creating: false))["agent_app"] is NSNull)
        // A target with an address is sent back as that address; a list is its bare id; anything else is kind:id.
        #expect(draft.clickup.map(\.reference) == ["https://app.clickup.com/1/v/o/s/9014", "77", "folder:88"])
        // A place shows under its name, or its id when it has none.
        #expect(draft.clickup.map(\.title) == ["Space", "Backlog", "88"])
        // A space saved as a link is the same place as the picker's `space:9014`.
        #expect(draft.clickup.first?.identity == "space:9014" && draft.clickup[1].identity == "list:77")
        #expect(PlaceChoice(SourceLocation(kind: "space", id: "9014", name: "Space", path: nil, account: nil), accounts: false).identity == draft.clickup[0].identity)
        #expect(draft.linear.map(\.reference) == ["team:ENG", "project:42"])
        // A Jira project goes back as its key, not its link: the API reads a link only when it is to an issue.
        #expect(draft.jira.map(\.reference) == ["project:WEB"])
        // Bitbucket repositories and their account come back and go back as they were; removing the source empties both.
        #expect(draft.bitbucketRepos == ["acme/site"] && draft.bitbucketAccountId == 6 && draft.reads(from: "bitbucket"))
        #expect(try json(draft.body(creating: false))["bitbucket_repos"] as? [String] == ["acme/site"])
        var removed = draft
        removed.clear("bitbucket")
        #expect(!removed.reads(from: "bitbucket") && removed.bitbucketAccountId == nil)
        #expect(try json(draft.body(creating: false))["jira_targets"] as? [String] == ["project:WEB"])
        #expect(try json(draft.body(creating: false))["slug"] as? String == "meal-plans")
    }

    @Test func aProjectMadeFromALinearProjectFollowsItInTheClientOfItsInitiative() throws {
        let project = LinearProject(id: "u1", slugId: "aaa111", name: "Website", url: nil, status: nil, statusType: nil, accountId: 4, account: "rob",
                                    teams: [], initiatives: [], pmProjects: [], viaTeam: [], suggestedClient: LinearClientRef(id: 3, slug: "acme", name: "Acme", color: nil))
        let draft = ProjectDraft(following: project)
        #expect(draft.isValid(creating: true))
        let body = try json(draft.body(creating: true))
        #expect(body["name"] as? String == "Website")
        #expect(body["client_id"] as? Int == 3)
        #expect(body["linear_targets"] as? [String] == ["project:aaa111"])
        #expect(draft.linear.first?.title == "Website")
        #expect(body["linear_account_id"] as? Int == 4)
        // No suggested client: the form asks for one.
        var unsure = project
        unsure.suggestedClient = nil
        #expect(!ProjectDraft(following: unsure).isValid(creating: true))
    }

    @Test func theAccountsAndTheListsTheFormPicksFromDecode() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let project = try decoder.decode(Project.self, from: Data(#"{"id":1,"slug":"a","name":"A","github_account_id":5,"clickup_account_id":null,"linear_account_id":6}"#.utf8))
        let draft = ProjectDraft(project)
        #expect(draft.githubAccountId == 5 && draft.clickupAccountId == nil && draft.linearAccountId == 6)
        #expect(try json(draft.body(creating: false))["linear_account_id"] as? Int == 6)

        let repos = try decoder.decode(GithubRepos.self, from: Data(#"{"repos":[{"full_name":"acme/site","description":null,"private":true,"pushed_at":"2026-12-01","account_id":5,"account":"rob"}],"problems":[]}"#.utf8))
        #expect(repos.repos.first?.fullName == "acme/site" && repos.repos.first?.private == true)
        #expect(PlaceChoice(repos.repos[0], accounts: true).detail == "rob")

        let found = try decoder.decode(SourceLocations.self, from: Data(#"{"locations":[{"kind":"list","id":"901","name":"Backlog","path":"Acme › Web","workspace":"1","account":"rob"},{"kind":"space","id":"7","name":"Web","path":"Acme"},{"kind":"team","id":"ENG","name":"Eng","path":"Acme › ENG"}],"problems":["x"]}"#.utf8))
        // A ClickUp list is its bare id; anything else is kind:id, as the API reads them back.
        #expect(found.locations.map(\.reference) == ["901", "space:7", "team:ENG"])
        #expect(PlaceChoice(found.locations[0], accounts: false).detail == "Acme › Web")
        #expect(PlaceChoice(found.locations[0], accounts: false).kind == "List")
    }
}
