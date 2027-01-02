import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
import SeferUI
@testable import PM

struct ImageTests {
    private func picture(_ width: Int, _ height: Int, alpha: Bool = false) -> Data {
        let space = CGColorSpaceCreateDeviceRGB()
        let info = alpha ? CGImageAlphaInfo.premultipliedLast.rawValue : CGImageAlphaInfo.noneSkipLast.rawValue
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info)!
        context.setFillColor(CGColor(red: 0.9, green: 0.2, blue: 0.4, alpha: alpha ? 0.5 : 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let data = NSMutableData()
        let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, context.makeImage()!, nil)
        CGImageDestinationFinalize(destination)
        return data as Data
    }

    private func size(_ data: Data) -> (Int, Int, String)? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = CGImageSourceGetType(source) as String?,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { return nil }
        return (properties[kCGImagePropertyPixelWidth] as? Int ?? 0, properties[kCGImagePropertyPixelHeight] as? Int ?? 0, type)
    }

    @Test func aBigPictureIsScaledDownToFit() throws {
        let original = picture(3200, 1600)
        let small = try #require(ImageUpload.shrink(original))
        let (width, height, type) = try #require(size(small))
        #expect(width == 1600 && height == 800)
        #expect(type == UTType.jpeg.identifier)
        #expect(small.count < original.count)
    }

    @Test func aPictureWithTransparencyStaysAPNG() throws {
        let small = try #require(ImageUpload.shrink(picture(2400, 1200, alpha: true)))
        #expect(size(small)?.2 == UTType.png.identifier)
    }

    @Test func aSmallPictureIsNotMadeLargerOrBigger() throws {
        let original = picture(200, 100)
        let kept = try #require(ImageUpload.shrink(original))
        let (width, height, _) = try #require(size(kept))
        #expect(width == 200 && height == 100)
        #expect(kept.count <= original.count)
    }

    @Test func somethingThatIsNotAPictureIsRefused() {
        #expect(ImageUpload.shrink(Data("hello".utf8)) == nil)
    }

    @Test func aPictureOnItsOwnLineIsRecognised() {
        #expect(MarkdownImage.parse("![mockup](https://example.com/a/b.png)") == .init(alt: "mockup", url: "https://example.com/a/b.png"))
        #expect(MarkdownImage.parse("![](https://example.com/a.webp \"A title\")") == .init(alt: "", url: "https://example.com/a.webp"))
        #expect(MarkdownImage.parse("  https://example.com/a.JPG?size=2  ") == .init(alt: "", url: "https://example.com/a.JPG?size=2"))
        for no in ["https://example.com/", "https://example.com/a.png.html", "![x](javascript:alert(1))", "![x](/local.png)", "see https://example.com/a.png", "[a](https://example.com/a.png)"] {
            #expect(MarkdownImage.parse(no) == nil, "\(no)")
        }
    }

    @Test func onlyLinearsOwnStorageIsReadThroughPm() {
        #expect(PictureSource.isLinearUpload("https://uploads.linear.app/ws/file/pic"))
        for other in ["http://uploads.linear.app/a/b", "https://linear.app/a/b", "https://uploads.linear.app.evil.example/a", "https://user@uploads.linear.app/a",
                      "https://uploads.linear.app:8443/a", "https://example.com/?u=uploads.linear.app", "nonsense"] {
            #expect(!PictureSource.isLinearUpload(other), "\(other)")
        }
    }

    @Test func aFileInAGithubRepositoryIsReadThroughPm() {
        for yes in ["https://github.com/acme/app/blob/716fe61/shots/a.png?raw=true", "https://github.com/acme/app/raw/main/a.png", "https://raw.githubusercontent.com/acme/app/main/a.png"] {
            #expect(PictureSource.isGithubRepoFile(yes), "\(yes)")
        }
        for no in ["http://github.com/acme/app/blob/abc/a.png", "https://github.com/acme/app/pull/9", "https://github.com/acme/app/blob/abc", "https://github.com.evil.example/acme/app/blob/abc/a.png",
                   "https://user@github.com/acme/app/blob/abc/a.png", "https://example.com/?u=github.com/acme/app/blob/abc/a.png", "nonsense"] {
            #expect(!PictureSource.isGithubRepoFile(no), "\(no)")
        }
    }

    @Test func picturesBecomeTheirOwnBlocks() {
        let blocks = MarkdownParser.blocks("Look:\n![shot](https://example.com/a.png)\nhttps://example.com/b.gif\n\n- ![in a list](https://example.com/c.png)")
        #expect(blocks == [
            .paragraph("Look:"),
            .image(alt: "shot", url: "https://example.com/a.png"),
            .image(alt: "", url: "https://example.com/b.gif"),
            .item(marker: "•", text: "![in a list](https://example.com/c.png)", indent: 0)
        ])
    }

    @MainActor @Test func aVeryLargePictureIsKeptSmallerButItsSizeStaysItsOwn() async throws {
        let address = "https://example.com/very-large.png"
        PictureLoader.remember(picture(5000, 3000), for: address)
        let loaded = try #require(await PictureLoader.load(address))
        // To the nearest point: the smaller copy has whole pixels, so its height can be a fraction off.
        #expect(loaded.size.width.rounded() == 5000 && loaded.size.height.rounded() == 3000)
    }
}

#if os(macOS)
import AppKit

@MainActor
struct ImagePasteTests {
    private func board(_ fill: (NSPasteboard) -> Void) -> NSPasteboard {
        let board = NSPasteboard(name: NSPasteboard.Name("pm.tests.\(UUID().uuidString)"))
        board.clearContents()
        fill(board)
        return board
    }

    private let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")!

    @Test func aPictureAloneOrWithItsAddressIsAPicture() {
        #expect(ImagePaste.prefersImage(overText: nil))
        #expect(ImagePaste.prefersImage(overText: "  \n"))
        #expect(ImagePaste.prefersImage(overText: "https://example.com/a.png"))
        #expect(!ImagePaste.prefersImage(overText: "42"))
        #expect(!ImagePaste.prefersImage(overText: "Look at https://example.com/a.png"))
    }

    @Test func aScreenshotOnItsOwnPastes() {
        let shot = board { $0.setData(png, forType: .png) }
        #expect(PasteTextView.hasImage(shot))
        #expect(PasteTextView.pastedImage(from: shot) == png)
    }

    @Test func aPictureCopiedInABrowserWithItsAddressPastes() {
        let copied = board { $0.setData(png, forType: .png); $0.setString("https://example.com/a.png", forType: .string) }
        #expect(PasteTextView.pastedImage(from: copied) == png)
    }

    @Test func textWithAPictureOfItselfPastesAsText() {
        let cell = board { $0.setData(png, forType: .png); $0.setString("Total\t12", forType: .string) }
        #expect(!PasteTextView.hasImage(cell))
        #expect(PasteTextView.pastedImage(from: cell) == nil)
    }

    @Test func theEditorSaysItCanReadAPictureAndOnlyThenKeepsPasteOn() {
        let view = PasteTextView()
        #expect(!view.readablePasteboardTypes.contains(.png))
        view.onImage = { _ in }
        #expect(view.readablePasteboardTypes.contains(.png) && view.readablePasteboardTypes.contains(.tiff))
    }
}
#endif
