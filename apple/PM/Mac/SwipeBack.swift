#if os(macOS)
import SwiftUI
import AppKit

/// One two-finger swipe, as the trackpad reports it: whether it is a swipe to go back (mostly sideways, towards the right), and how
/// far along it is. Kept apart from the view so it can be tested.
nonisolated struct SwipeBackGesture: Equatable {
    enum Verdict { case undecided, back, ignored }

    /// Travel, in points, at which the peek is fully out; letting go past `commitAt` of it goes back.
    static let distance: CGFloat = 140
    static let commitAt: CGFloat = 0.6

    private(set) var verdict = Verdict.undecided
    private var dx: CGFloat = 0
    private var dy: CGFloat = 0

    /// Adds a step of finger movement (`dx` positive when the fingers move right).
    mutating func add(dx: CGFloat, dy: CGFloat) {
        switch verdict {
        case .ignored: return
        case .back: self.dx += dx
        case .undecided:
            self.dx += dx
            self.dy += dy
            // Wait for a few points of movement, then it is a back swipe only if it is clearly sideways and heading right.
            guard abs(self.dx) + abs(self.dy) >= 6 else { return }
            verdict = self.dx > 0 && self.dx > abs(self.dy) * 1.5 ? .back : .ignored
        }
    }

    /// 0 (not started) to 1 (the peek is fully out).
    var progress: CGFloat { verdict == .back ? min(max(dx, 0) / Self.distance, 1) : 0 }
    /// Whether letting go now goes back.
    var commits: Bool { verdict == .back && progress >= Self.commitAt }
}

/// The small rounded square with a back arrow that slides in from the left edge while you swipe.
struct SwipeBackPeek: View {
    var progress: CGFloat
    var armed: Bool

    private let size: CGFloat = 38

    var body: some View {
        RoundedRectangle(cornerRadius: 10, style: .continuous)
            .fill(armed ? Theme.accent : Theme.raised)
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(armed ? Color.clear : Theme.divider))
            .overlay(Lucide("chevron-left", size: 18).foregroundStyle(armed ? Theme.onAccent : Theme.primary))
            .frame(width: size, height: size)
            .shadow(color: .black.opacity(0.18), radius: 8, y: 2)
            // Out of sight to begin with, fully in view at progress 1.
            .offset(x: -size + (size + 14) * progress)
            .opacity(Double(min(progress * 3, 1)))
            .scaleEffect(armed ? 1.06 : 1)
            .animation(.easeOut(duration: 0.12), value: armed)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// Follows the two-finger swipe to the right in any of the app's windows, the Mac's standard "back". One monitor for the app, not one
/// per page: the pushed page is a different view from the one the monitor was set up behind, and comparing windows per view missed it.
@Observable
final class SwipeBackController {
    static let shared = SwipeBackController()

    /// The swipe in progress, for the peek.
    private(set) var gesture: SwipeBackGesture?

    private var router: AppRouter { Shared.router }
    private var monitor: Any?
    private var tracking: SwipeBackGesture?
    private var isTracking = false
    /// The momentum that follows a swipe we took over is swallowed too, so the page underneath does not scroll with it.
    private var swallowMomentum = false

    func start() {
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
            self?.handle(event) ?? event
        }
    }

    private func handle(_ event: NSEvent) -> NSEvent? {
        // A mouse wheel has no phases, and a panel (the launcher, New task) has no pages; only a swipe in a window can be followed.
        guard event.hasPreciseScrollingDeltas, !(event.window is NSPanel) else { return event }

        if event.momentumPhase != [] {
            guard swallowMomentum else { return event }
            if event.momentumPhase == .ended || event.momentumPhase == .cancelled { swallowMomentum = false }
            return nil
        }

        if event.phase.contains(.began) || event.phase.contains(.mayBegin) {
            tracking = router.path.isEmpty ? nil : SwipeBackGesture()
            swallowMomentum = false
        }
        guard var current = tracking else { return event }

        if event.phase.contains(.changed) || event.phase.contains(.began) {
            // The fingers' direction, whichever way the "natural scrolling" setting turns the deltas.
            let sign: CGFloat = event.isDirectionInvertedFromDevice ? 1 : -1
            current.add(dx: event.scrollingDeltaX * sign, dy: event.scrollingDeltaY * sign)
            tracking = current
            switch current.verdict {
            case .ignored: tracking = nil; return event
            case .undecided: return event
            case .back: gesture = current; return nil
            }
        }

        if event.phase.contains(.ended) || event.phase.contains(.cancelled) {
            tracking = nil
            gesture = nil
            guard current.verdict == .back else { return event }
            if current.commits && !event.phase.contains(.cancelled), !router.path.isEmpty { router.path.removeLast() }
            swallowMomentum = true
            return nil
        }
        return current.verdict == .back ? nil : event
    }
}

private struct SwipeBack: ViewModifier {
    func body(content: Content) -> some View {
        let controller = SwipeBackController.shared
        content
            .onAppear { controller.start() }
            .overlay(alignment: .leading) {
                if let gesture = controller.gesture { SwipeBackPeek(progress: gesture.progress, armed: gesture.commits).padding(.leading, 14) }
            }
    }
}

extension View {
    /// The Mac's standard two-finger swipe to go back, over a page that has pushed pages on `AppRouter.path`: a small rounded square
    /// with a back arrow slides in from the left edge as you swipe, and letting go far enough pops the page.
    func swipeBack() -> some View { modifier(SwipeBack()) }
}
#endif
