/// One run of some work at a time: a call made while one is under way asks for one more after it, however many call, and
/// returns when that is done, so what it asked about is covered.
@MainActor
final class Coalescer {
    private var running: Task<Void, Never>?
    private var again = false

    func run(_ work: @escaping @MainActor () async -> Void) async {
        if let running {
            again = true
            return await running.value
        }
        let task = Task {
            repeat {
                again = false
                await work()
            } while again
            running = nil
        }
        running = task
        await task.value
    }

    /// Returns when the run under way, if there is one, is done.
    func wait() async { await running?.value }
}
