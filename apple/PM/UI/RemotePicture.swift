import SwiftUI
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
}

enum PicturePhase {
    case loading
    case loaded(Image)
    case failed
}

/// Reads and remembers pictures for the thumbnails and the lightbox.
@MainActor
enum PictureLoader {
    private static let cache = NSCache<NSString, PlatformImage>()

    /// Puts a picture in the memory cache as if it had been read from `address` (the tests draw pictures without a network).
    static func remember(_ data: Data, for address: String) {
        if let loaded = PlatformImage(data: data) { cache.setObject(loaded, forKey: address as NSString) }
    }

    static func picture(_ address: String) async -> Image? {
        if let hit = cache.object(forKey: address as NSString) { return image(hit) }
        guard let url = URL(string: address) else { return nil }
        do {
            let data: Data
            if PictureSource.isLinearUpload(address) {
                data = try await Shared.session.client().bytes("/linear-images", query: ["url": address])
            } else {
                let (bytes, response) = try await URLSession.shared.data(from: url)
                guard (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? true else { return nil }
                data = bytes
            }
            guard let loaded = PlatformImage(data: data) else { return nil }
            cache.setObject(loaded, forKey: address as NSString)
            return image(loaded)
        } catch {
            return nil
        }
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
                if let image = await PictureLoader.picture(address) { phase = .loaded(image) } else { phase = .failed }
            }
    }
}
