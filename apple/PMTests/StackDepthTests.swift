#if os(iOS)
import Foundation
import SwiftUI
import Testing
import UIKit
import SeferBrand
import SeferUI
@testable import PM

/// A real iPhone's main thread has 1 MB of stack, and `make install-iphone` builds Debug, whose frames are large: a view tree nested
/// too deeply in one type overflows it and the app closes (SDC-362). The simulator's stack is 8 MB, so it never crashes there; this
/// measures how deep drawing a page goes instead.
@Suite(.serialized)
struct StackDepthTests {
    /// How far below the top of the main thread's stack `draw` reached, in bytes: the stack under here is filled with a pattern first,
    /// and the lowest byte that no longer holds it is as deep as anything went.
    @MainActor
    private func stackDepth(_ draw: () async -> Void) async -> Int {
        let top = UInt(bitPattern: pthread_get_stackaddr_np(pthread_self()))
        let bottom = top - UInt(min(pthread_get_stacksize_np(pthread_self()), 4 << 20))
        paint(from: bottom)
        await draw()
        var address = bottom
        while address < top, UnsafePointer<UInt8>(bitPattern: address)!.pointee == 0xA5 { address += 1 }
        return Int(top - address)
    }

    /// Fills the unused stack from `bottom` up to a little under this call. Not async: an async function's locals are not on the stack.
    @inline(never)
    private func paint(from bottom: UInt) {
        var here: UInt8 = 0
        let current = withUnsafeMutablePointer(to: &here) { UInt(bitPattern: $0) }
        memset(UnsafeMutableRawPointer(bitPattern: bottom)!, 0xA5, Int(current - bottom) - 16_384)
    }

    @MainActor
    private func show(_ view: some View, width: CGFloat) async {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first!
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: width, height: 852)
        window.rootViewController = UIHostingController(rootView: view.environment(AppSession(connection: Connection(url: "http://127.0.0.1:1", token: "none")))
            .environment(AppRouter()).brandTheme(.pm))
        window.isHidden = false
        for _ in 0..<6 {
            try? await Task.sleep(for: .milliseconds(100))
            window.layoutIfNeeded()
        }
        window.isHidden = true
    }

    /// The calm look is the iPhone's (narrow) and the iPad's (wide); without it is the page the Mac's other layout draws.
    @Test(arguments: [(true, 390.0), (true, 1000.0), (false, 390.0), (false, 1000.0)])
    @MainActor func aTaskPageFitsInAPhonesStack(calm: Bool, width: Double) async throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let json = """
        {"id":987656,"title":"Update the dependencies","body":"Update what is out of date and run the tests.","source":"pm","state":"active","hold":"in_review","status":"In progress","focus":false,"kind":"task","external_id":"SR-13",
         "client_name":"Globex","client_slug":"globex","client_color":"#c0392b","project_name":"Shop","project_slug":"shop","project_id":1,"project_repos":["/Users/example/shop"],"project_repo_path":"/Users/example/shop",
         "due_date":"2027-01-03",
         "subtasks":[{"id":2,"title":"Check the changelogs","source":"pm","state":"open","focus":false,"kind":"task"}],
         "thread_states":[{"id":1,"thread_id":"a","title":"Update","status":"needs_you","app":"t3","link":"t3://thread/a","question":{"request_id":"q","questions":[{"id":"1","header":"Version","question":"Which version?","options":[{"label":"Latest","description":"The newest"},{"label":"Pinned"}]}]}}],
         "pull_requests":[{"id":3,"title":"Update the dependencies","source":"github","state":"open","focus":false,"kind":"pr","url":"https://example.com/pull/1","external_id":"example/shop#1"}],
         "emails":[{"id":1,"account_id":1,"thread_id":"t","subject":"Dependencies","account_email":"dana@example.com"}],
         "recurring":true,"recurring_label":"Weekly on Sunday","open_pr":true,"auto_merge":false,"comment_count":1,"last_agent_type":"research",
         "schedule":{"repeat":{"every":1,"unit":"week","from":"due"},"show_days":0,"agent":{"type":"research","time":"09:00"},"zone":"UTC"},
         "background_runs":[{"id":1,"action":"research","status":"done","reply":false,"steps":[],"created_at":"2026-12-28T04:27:43Z","started_at":"2026-12-28T04:27:43Z","finished_at":"2026-12-28T04:28:00Z"}],
         "agent_response":{"action":"research","reply":false,"can_reply":true,"finished_at":"2026-12-28T04:28:00Z","text":"**Summary:** Nothing to do.\\n\\n| Step | Result |\\n|---|---|\\n| Tests | Passed |"}}
        """
        let detail = try decoder.decode(TaskDetail.self, from: Data(json.utf8))
        let page = TaskDetailBody(detail: detail)
        let depth = await stackDepth {
            if calm { await show(page.calmLook(), width: width) } else { await show(page, width: width) }
        }
        print("Task page stack depth (calm \(calm), \(Int(width)) wide): \(depth / 1024) KB")
        // Room under 1 MB for the sheet and navigation the app puts around the page.
        #expect(depth < 700 * 1024)
    }
}
#endif
