#if os(macOS)
import Foundation
import Testing
@testable import PM

struct SwipeBackTests {
    private func swipe(_ steps: [(CGFloat, CGFloat)]) -> SwipeBackGesture {
        var gesture = SwipeBackGesture()
        for (dx, dy) in steps { gesture.add(dx: dx, dy: dy) }
        return gesture
    }

    @Test func aSidewaysSwipeToTheRightGoesBackWhenItTravelsFarEnough() {
        let short = swipe([(10, 1), (20, 0), (20, 2)])
        #expect(short.verdict == .back)
        #expect(!short.commits)
        let long = swipe([(10, 1), (40, 0), (50, 2), (30, 0)])
        #expect(long.commits)
        #expect(long.progress <= 1)
    }

    @Test func aSwipeToTheLeftOrDownTheListIsLeftAlone() {
        #expect(swipe([(-12, 0), (-30, 1)]).verdict == .ignored)
        #expect(swipe([(3, 12), (4, 30)]).verdict == .ignored)
        #expect(swipe([(-12, 0), (200, 0)]).progress == 0)
    }

    @Test func backingOffTheSwipeUnarmsIt() {
        let gesture = swipe([(60, 0), (50, 0), (-80, 0)])
        #expect(gesture.verdict == .back)
        #expect(!gesture.commits)
    }
}
#endif
