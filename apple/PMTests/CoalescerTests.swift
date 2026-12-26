import Testing
@testable import PM

@MainActor
struct CoalescerTests {
    @Test func callsMadeWhileOneRunsShareOneMoreRun() async throws {
        let coalescer = Coalescer()
        var runs = 0
        let work: @MainActor () async -> Void = {
            runs += 1
            try? await Task.sleep(for: .milliseconds(50))
        }
        let first = Task { await coalescer.run(work) }
        try await Task.sleep(for: .milliseconds(10))
        async let second: Void = coalescer.run(work)
        async let third: Void = coalescer.run(work)
        _ = await (second, third)
        await first.value
        #expect(runs == 2)
        await coalescer.run(work)
        #expect(runs == 3)
    }
}
