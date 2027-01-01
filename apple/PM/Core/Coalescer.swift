/// One run of some work at a time: a call made while one is under way asks for one more after it, however many call, and
/// returns when that is done, so what it asked about is covered. That one more run is the latest caller's work.
@MainActor
final class Coalescer {
    private var running: Task<Void, Never>?
    private var again = false
    private var latest: (@MainActor () async -> Void)?

    func run(_ work: @escaping @MainActor () async -> Void) async {
        latest = work
        if let running {
            again = true
            return await running.value
        }
        let task = Task {
            repeat {
                again = false
                await latest?()
            } while again
            running = nil
            latest = nil
        }
        running = task
        await task.value
    }

    /// Returns when the run under way, if there is one, is done.
    func wait() async { await running?.value }
}
