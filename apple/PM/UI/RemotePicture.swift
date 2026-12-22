import SwiftUI
import ImageIO
#if os(macOS)
import AppKit
private typealias PlatformImage = NSImage
#else
import UIKit
private typealias PlatformImage = UIImage
#endif

/// Where a picture in Markdown comes from, which decides how it is read.
nonisolated enum PictureSource {
    /// Linear keeps the pictures of its issues private (https://uploads.linear.app/...): a plain request is refused, so pm reads them
    /// with the connected Linear account and hands them on (GET /linear-images). The text keeps Linear's own address.
    static func isLinearUpload(_ address: String) -> Bool {
        guard let url = URL(string: address) else { return false }
        return url.scheme == "https" && url.host() == "uploads.linear.app" && url.user == nil && url.port == nil
    }

    /// A file in a GitHub repository (github.com/<owner>/<repo>/blob/<ref>/<file>, which is how an agent links the screenshots it commits):
    /// in a private repository a plain request gets GitHub's sign-in page, so pm reads it with the connected GitHub account (GET /github-images).
    static func isGithubRepoFile(_ address: String) -> Bool {
        guard let url = URL(string: address), url.scheme == "https", url.user == nil, url.port == nil else { return false }
        let parts = url.path.split(separator: "/")
        switch url.host() {
        case "github.com": return parts.count >= 5 && ["blob", "raw"].contains(parts[2])
        case "raw.githubusercontent.com": return parts.count >= 4
        default: return false
        }
    }
}

enum PicturePhase {
    case loading
    /// With the picture's own size, so a thumbnail can be exactly as wide as the picture is at its height.
    case loaded(Image, size: CGSize)
    case failed
}

/// Reads and remembers pictures for the thumbnails and the lightbox.
@MainActor
enum PictureLoader {
    /// A decoded picture takes four bytes a pixel however small its file is, so the memory kept for them is bounded (the oldest go),
    /// and a picture with more pixels than `maxPixels` is kept smaller.
    private static let cache: NSCache<NSString, PlatformImage> = {
        let cache = NSCache<NSString, PlatformImage>()
        cache.totalCostLimit = 96 * 1024 * 1024
        return cache
    }()
    static let maxPixels = 12_000_000

    /// The picture in `data` and the memory it takes. Its `size` stays the file's own, also when it is kept with fewer pixels.
    private static func decode(_ data: Data) -> (picture: PlatformImage, cost: Int)? {
        guard let picture = PlatformImage(data: data) else { return nil }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int, let height = properties[kCGImagePropertyPixelHeight] as? Int
        else { return (picture, data.count) }
        guard width * height > maxPixels else { return (picture, width * height * 4) }
        let side = Int(Double(max(width, height)) * (Double(maxPixels) / Double(width * height)).squareRoot())
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side]
        guard let small = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return (picture, width * height * 4) }
        #if os(macOS)
        let shrunk = NSImage(cgImage: small, size: picture.size)
        #else
        let shrunk = UIImage(cgImage: small, scale: CGFloat(small.width) / picture.size.width, orientation: .up)
        #endif
        return (shrunk, small.width * small.height * 4)
    }

    private static func keep(_ data: Data, as key: NSString) -> PlatformImage? {
        guard let loaded = decode(data) else { return nil }
        cache.setObject(loaded.picture, forKey: key, cost: loaded.cost)
        return loaded.picture
    }

    /// Puts a picture in the memory cache as if it had been read from `address` (the tests draw pictures without a network).
    static func remember(_ data: Data, for address: String) {
        _ = keep(data, as: address as NSString)
    }

    static func picture(_ address: String) async -> Image? { await load(address)?.image }

    static func load(_ address: String) async -> (image: Image, size: CGSize)? {
        if let hit = cache.object(forKey: address as NSString) { return (image(hit), hit.size) }
        guard let url = URL(string: address) else { return nil }
        do {
            let data: Data
            if PictureSource.isLinearUpload(address) {
                data = try await Shared.session.client().bytes("/linear-images", query: ["url": address])
            } else if PictureSource.isGithubRepoFile(address), let kept = try? await Shared.session.client().bytes("/github-images", query: ["url": address]) {
                // Without a connected GitHub account that can read it (a public repository's file, say), it is asked for as it is below.
                data = kept
            } else {
                let (bytes, response) = try await URLSession.shared.data(from: url)
                guard (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? true else { return nil }
                data = bytes
            }
            guard let loaded = keep(data, as: address as NSString) else { return nil }
            return (image(loaded), loaded.size)
        } catch {
            return nil
        }
    }

    /// The picture of a link's card (its Open Graph image). pm reads it from the site and remembers it for a few hours (GET /link-images), so the
    /// app never asks the site, and nothing is kept in pm's database. A failure draws nothing.
    static func linkPicture(_ address: String) async -> Image? {
        let key = "link:\(address)" as NSString
        if let hit = cache.object(forKey: key) { return image(hit) }
        guard let data = try? await Shared.session.client().bytes("/link-images", query: ["url": address]), let loaded = keep(data, as: key) else { return nil }
        return image(loaded)
    }

    private static func image(_ loaded: PlatformImage) -> Image {
        #if os(macOS)
        Image(nsImage: loaded)
        #else
        Image(uiImage: loaded)
        #endif
    }
}

/// A picture at an address, drawn by `content` as it loads: what `AsyncImage` does, and also for the pictures only pm can read.
struct RemotePicture<Content: View>: View {
    var address: String
    @ViewBuilder var content: (PicturePhase) -> Content
    @State private var phase = PicturePhase.loading

    var body: some View {
        content(phase)
            .task(id: address) {
                phase = .loading
                if let loaded = await PictureLoader.load(address) { phase = .loaded(loaded.image, size: loaded.size) } else { phase = .failed }
            }
    }
}

/// The picture of a link's card at `address` (its own site's), read through pm (see `PictureLoader.linkPicture`), filling its frame.
struct LinkPicture: View {
    var address: String
    @State private var loaded: Image?

    var body: some View {
        ZStack {
            Theme.raised
            if let loaded { loaded.resizable().aspectRatio(contentMode: .fill) }
        }
        .task(id: address) { loaded = await PictureLoader.linkPicture(address) }
        .accessibilityHidden(true)
    }
}
