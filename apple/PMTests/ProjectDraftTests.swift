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

    @Test func theBodyTrimsBlanksToNullAndSplitsTargetsIntoLines() throws {
        var draft = ProjectDraft(clientId: 7)
        draft.name = " Site Redesign "
        draft.repos = "/Users/me/site\n  /Users/me/api \n\n"
        draft.githubRepos = "acme/site\n acme/api "
        draft.clickup = "901\n  space:123 \n\nhttps://app.clickup.com/1/v/li/2\n"
        draft.linear = "team:ENG"
        draft.jira = "WEB\n project:API \n"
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
        #expect(body["auto_pr"] as? Bool == true)
        #expect(body["assigned_only"] as? Bool == false)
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
    }

    @Test func aProjectFromTheServerBecomesADraftAndBack() throws {
        let data = Data(##"""
        {"id":1,"slug":"meal-plans","name":"Meal Plans","status":"paused","description":"d","repo_path":"/p","repos":["/p","/q"],"client_id":4,"client_slug":"acme","client_name":"Acme",
         "github_repo":"acme/site","github_repos":["acme/site","acme/api"],"base_branch":"develop","instructions":"Be careful","agent_provider":"claudeAgent","agent_model":"m","agent_app":"codex","auto_pr":null,"assigned_only":false,
         "notes_file":"Acme/site.md",
         "clickup_targets":[{"id":"9014","kind":"space","url":"https://app.clickup.com/1/v/o/s/9014","name":"Space"},{"id":"77","kind":"list","name":"Backlog"},{"id":"88","kind":"folder"}],
         "linear_targets":[{"id":"ENG","kind":"team","name":"Eng"},{"id":42,"kind":"project"}],
         "jira_targets":[{"id":"WEB","kind":"project","name":"Website","url":"https://acme.atlassian.net/browse/WEB"}]}
        """##.utf8)
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let project = try decoder.decode(Project.self, from: data)
        let draft = ProjectDraft(project)
        #expect(draft.clientId == 4)
        #expect(draft.status == "paused")
        #expect(draft.repos == "/p\n/q")
        #expect(draft.githubRepos == "acme/site\nacme/api")
        #expect(draft.pullRequest == .client)
        #expect(!draft.assignedOnly)
        // The app the project's agents start in goes back as it came; empty follows Settings (sent as null).
        #expect(draft.agentApp == "codex")
        #expect(try json(draft.body(creating: false))["agent_app"] as? String == "codex")
        var following = draft
        following.agentApp = ""
        #expect(try json(following.body(creating: false))["agent_app"] is NSNull)
        // A target with an address is sent back as that address; a list is its bare id; anything else is kind:id.
        #expect(draft.clickup == "https://app.clickup.com/1/v/o/s/9014\n77\nfolder:88")
        #expect(draft.linear == "team:ENG\nproject:42")
        // A Jira project goes back as its key, not its link: the API reads a link only when it is to an issue.
        #expect(draft.jira == "project:WEB")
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
        #expect(body["linear_account"] as? Int == 4)
        // Editing a project leaves the account it already has alone.
        #expect(try json(draft.body(creating: false))["linear_account"] == nil)
        // No suggested client: the form asks for one.
        var unsure = project
        unsure.suggestedClient = nil
        #expect(!ProjectDraft(following: unsure).isValid(creating: true))
    }
}
