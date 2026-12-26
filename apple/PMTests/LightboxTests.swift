import CoreGraphics
import Testing
@testable import PM

struct LightboxTests {
    let picture = CGSize(width: 360, height: 200)
    let room = CGSize(width: 400, height: 600)

    private func pan(_ x: CGFloat, _ y: CGFloat, scale: CGFloat) -> CGSize {
        ImageLightbox.pan(CGSize(width: x, height: y), scale: scale, picture: picture, room: room)
    }

    @MainActor @Test func aPictureThatFitsStaysInTheMiddle() {
        #expect(pan(80, -80, scale: 1) == .zero)
    }

    @MainActor @Test func aZoomedPictureMovesUntilItsEdgeMeetsTheRoom() {
        // Twice as large: 720 × 400, so 160 to each side and nowhere up or down.
        #expect(pan(100, 50, scale: 2) == CGSize(width: 100, height: 0))
        #expect(pan(-900, 0, scale: 2) == CGSize(width: -160, height: 0))
        // Four times: 1440 × 800.
        #expect(pan(900, -900, scale: 4) == CGSize(width: 520, height: -100))
    }
}
