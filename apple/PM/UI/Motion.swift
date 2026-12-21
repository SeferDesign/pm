import SwiftUI
import SeferBrand

/// The app's few, quiet movements (SDC-253; their values are the brand's, `BrandMotion`): things fade and drift a few points into place instead of appearing, and a press gives a
/// little. Each is short (under a third of a second), eases out, and is gone with Reduce Motion, which is checked here rather than
/// at each use. The web app's counterparts are the `motion-*` classes in `web/app/globals.css`; keep the two in step.
enum Motion {
    /// A lane, a row or a page arriving.
    static let reveal = BrandMotion.reveal
    /// A lane folding or opening.
    static let fold = BrandMotion.fold
    /// A pressed button letting go: a spring that overshoots a hair.
    static let release = BrandMotion.release
    /// How far a lane or a row rises while it fades in.
    static let rise = BrandMotion.rise
    /// The pause between one lane starting and the next, so a page settles top to bottom rather than all at once.
    static let stagger = BrandMotion.stagger
    /// Rows beyond the first screenful just appear: nobody sees them arrive, and a long page should not take a second to finish.
    static let staggered = 10

    /// Whether a page has already arrived with its lanes staged since the app opened. Only the first does: every later page just appears, so moving about never feels slow.
    @MainActor static var hasArrived = false

    /// Unit tests draw views without a screen, where nothing runs `onAppear`: a view that starts hidden would be drawn blank.
    static let live = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil
}

/// Fades a view in and lifts it into place the first time it appears (`order` puts a pause before it, one `Motion.stagger` per step).
/// `enabled` is read once, when the view is made: a row that scrolls into view later, or arrives after the page has settled, is not
/// animated again, and one drawn with Reduce Motion on is simply there.
private struct Reveal: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown: Bool
    var order: Int

    init(order: Int, enabled: Bool) {
        self.order = order
        _shown = State(initialValue: !(enabled && Motion.live))
    }

    func body(content: Content) -> some View {
        content
            .opacity(shown ? 1 : 0)
            .offset(y: shown ? 0 : Motion.rise)
            .onAppear {
                guard !shown else { return }
                if reduceMotion { shown = true; return }
                withAnimation(Motion.reveal.delay(Double(min(order, Motion.staggered)) * Motion.stagger)) { shown = true }
            }
    }
}

extension View {
    /// Arrives with a fade and a small rise, after `order` beats (a page's lanes, one after another).
    func reveal(order: Int = 0, enabled: Bool = true) -> some View { modifier(Reveal(order: order, enabled: enabled)) }
}

/// A button that gives under a press and springs back: a few percent smaller while it is held. Reduce Motion keeps the fill but not the squeeze.
private struct PressFeel: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var pressed: Bool
    var amount: CGFloat

    func body(content: Content) -> some View {
        content
            .scaleEffect(pressed && !reduceMotion ? amount : 1)
            .animation(reduceMotion ? nil : pressed ? .easeOut(duration: 0.08) : Motion.release, value: pressed)
    }
}

extension View {
    /// Squeezes slightly while `pressed`, and springs back on release.
    func pressFeel(_ pressed: Bool, amount: CGFloat = 0.94) -> some View { modifier(PressFeel(pressed: pressed, amount: amount)) }
}

/// A mark that pops when the thing it stands for changes (a checkbox ticking, a status turning to done): it swells past its size and
/// settles. Nothing happens on first draw, only when `value` changes, and not at all with Reduce Motion.
private struct Pop<Value: Equatable>: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var value: Value

    func body(content: Content) -> some View {
        if reduceMotion || !Motion.live {
            content
        } else {
            content.keyframeAnimator(initialValue: 1.0, trigger: value) { view, scale in
                view.scaleEffect(scale)
            } keyframes: { _ in
                KeyframeTrack {
                    CubicKeyframe(0.8, duration: 0.07)
                    SpringKeyframe(1.0, duration: 0.4, spring: .bouncy(duration: 0.4, extraBounce: 0.25))
                }
            }
        }
    }
}

extension View {
    func pop<Value: Equatable>(on value: Value) -> some View { modifier(Pop(value: value)) }
}
