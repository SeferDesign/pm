import Foundation
import ImageIO
import UniformTypeIdentifiers

/// What POST /images takes (the picture as base64) and gives back (its address, to write into the Markdown).
nonisolated struct ImageUploadBody: Encodable, Sendable {
    var data: String
}

nonisolated struct UploadedImage: Decodable, Sendable {
    var url: String
}

/// A picture pasted into a note or a description: shrunk here, kept by pm, and written into the text as `![image](address)`.
/// The web editor does the same.
nonisolated enum ImageUpload {
    /// The longest side a pasted picture keeps.
    static let longestSide = 1600
    static let quality = 0.82

    /// The line a picture is written as while it uploads.
    static func placeholder(_ number: Int) -> String { "![Uploading image \(number)…]()" }
    static func markdown(_ url: String) -> String { "![image](\(url))" }

    /// The picture as a smaller one: scaled down to `longestSide`, as JPEG (PNG where it has transparency). A GIF is left alone (it may
    /// move), and so is a PNG, JPEG or WebP that is already smaller than what this would make. Nil when the bytes are not a picture.
    static func shrink(_ data: Data) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = CGImageSourceGetType(source) as String? else { return nil }
        if type == UTType.gif.identifier { return data }
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let width = (properties?[kCGImagePropertyPixelWidth] as? Int) ?? 0
        let height = (properties?[kCGImagePropertyPixelHeight] as? Int) ?? 0
        let side = min(longestSide, max(width, height))
        guard side > 0 else { return nil }
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let clear: [CGImageAlphaInfo] = [.first, .last, .premultipliedFirst, .premultipliedLast, .alphaOnly]
        let output: UTType = clear.contains(image.alphaInfo) ? .png : .jpeg
        let encoded = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(encoded, output.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        let keepsOriginal = side == max(width, height) && [UTType.png, .jpeg, .webP].map(\.identifier).contains(type) && data.count <= encoded.length
        return keepsOriginal ? data : encoded as Data
    }
}

/// A line of Markdown that is only a picture: `![alt](address)`, or an address of a picture on its own. Only web addresses count.
nonisolated enum MarkdownImage {
    struct Found: Equatable, Sendable {
        var alt: String
        var url: String
    }

    static func parse(_ line: String) -> Found? {
        let text = line.trimmingCharacters(in: .whitespaces)
        if let match = text.wholeMatch(of: /!\[([^\]]*)\]\(\s*(https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\s*\)/) { return Found(alt: String(match.output.1), url: String(match.output.2)) }
        // A bare address: what matters is where its path ends, not its query.
        if text.wholeMatch(of: /https?:\/\/\S+/) != nil, let path = URL(string: text)?.path,
           path.range(of: #"\.(png|jpe?g|gif|webp|avif|bmp|svg)$"#, options: [.regularExpression, .caseInsensitive]) != nil {
            return Found(alt: "", url: text)
        }
        return nil
    }
}

extension AppSession {
    /// Has pm keep a picture (already shrunk) and answers with its address.
    func uploadImage(_ data: Data) async throws -> String {
        let saved: UploadedImage = try await client().send("POST", "/images", body: ImageUploadBody(data: data.base64EncodedString()))
        return saved.url
    }
}
