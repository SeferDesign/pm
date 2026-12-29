import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Something sent along with a message: a picture or a PDF, the text of a file or of a long paste, or something in pm.
nonisolated struct ChatAttachment: Codable, Hashable, Identifiable, Sendable {
    enum Kind: String, Codable, Sendable { case image, pdf, text, task, project, client, note }
    var id = UUID().uuidString.lowercased()
    var kind: Kind
    var name: String
    /// The words sent for it (a file's, a paste's, or what pm holds about the thing).
    var text: String?
    /// The copy kept beside the chats, for a picture or a PDF.
    var file: String?
    /// The app's own link to the thing in pm.
    var link: String?

    var icon: String {
        switch kind {
        case .image: "image"
        case .pdf, .text: "file-text"
        case .task: "circle-check"
        case .project: "folder-kanban"
        case .client: "users"
        case .note: "notebook-pen"
        }
    }

    var mediaType: String {
        switch kind {
        case .image: file?.hasSuffix(".jpg") == true ? "image/jpeg" : "image/png"
        case .pdf: "application/pdf"
        default: "text/plain"
        }
    }
}

/// A file or a paste, read and ready to attach. `bytes` are kept beside the chats for a picture or a PDF.
nonisolated struct ChatAttachmentDraft: Sendable {
    var attachment: ChatAttachment
    var bytes: Data?

    static let textLimit = 200_000, pdfLimit = 10_000_000
    /// The longest side a picture is sent at: what the model looks at anyway.
    static let pictureSide = 1568

    static func file(_ url: URL) throws -> ChatAttachmentDraft {
        let name = url.lastPathComponent
        let type = UTType(filenameExtension: url.pathExtension) ?? .data
        if (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true { throw ChatFailure("Folders cannot be attached") }
        let data = try Data(contentsOf: url)
        if type.conforms(to: .image) { return try picture(data, name: name) }
        if type.conforms(to: .pdf) {
            guard data.count <= pdfLimit else { throw ChatFailure("\(name) is over 10 MB") }
            return ChatAttachmentDraft(attachment: ChatAttachment(kind: .pdf, name: name), bytes: data)
        }
        guard data.count <= textLimit else { throw ChatFailure("\(name) is over 200 KB") }
        guard let text = String(data: data, encoding: .utf8), !text.contains("\0") else { throw ChatFailure("\(name) is not a picture, a PDF or text") }
        return ChatAttachmentDraft(attachment: ChatAttachment(kind: .text, name: name, text: text))
    }

    static func picture(_ data: Data, name: String) throws -> ChatAttachmentDraft {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: pictureSide, kCGImageSourceCreateThumbnailWithTransform: true]
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw ChatFailure("\(name) could not be read as a picture")
        }
        // PNG keeps a screenshot sharp; a photo that would be huge as one goes as JPEG.
        func encode(_ type: UTType) -> Data? {
            let out = NSMutableData()
            guard let destination = CGImageDestinationCreateWithData(out, type.identifier as CFString, 1, nil) else { return nil }
            CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
            return CGImageDestinationFinalize(destination) ? out as Data : nil
        }
        var bytes = encode(.png)
        var suffix = "png"
        if (bytes?.count ?? 0) > 2_000_000 { bytes = encode(.jpeg); suffix = "jpg" }
        guard let bytes else { throw ChatFailure("\(name) could not be read as a picture") }
        var attachment = ChatAttachment(kind: .image, name: name)
        attachment.file = "\(attachment.id).\(suffix)"
        return ChatAttachmentDraft(attachment: attachment, bytes: bytes)
    }

    /// A paste long enough to stand as an attachment rather than fill the box.
    static func isLong(_ text: String) -> Bool {
        text.count > 1000 || text.split(separator: "\n", omittingEmptySubsequences: false).count > 12
    }

    static func paste(_ text: String) -> ChatAttachmentDraft {
        let first = Chat.title(for: String(text.prefix(200)))
        return ChatAttachmentDraft(attachment: ChatAttachment(kind: .text, name: first.isEmpty ? "Pasted text" : first, text: String(text.prefix(textLimit))))
    }
}
