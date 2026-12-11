#if os(macOS)
import Foundation

/// What Call Transcription downloads: the sherpa-onnx engine and its models, each pinned to an exact URL, size and SHA-256.
/// Nothing here ships inside PM.app; `CTInstaller` puts it under ~/Library/Application Support/PM/CallTranscription.
nonisolated struct CTFile: Hashable, Sendable {
    /// The name it is saved as in the component's folder (an archive is unpacked instead).
    var name: String
    var url: URL
    var sha256: String
    var size: Int64
    /// For a .tar.bz2: the paths inside it to keep, relative to its top folder (the rest is never unpacked).
    var keep: [String]? = nil
}

nonisolated struct CTComponent: Identifiable, Hashable, Sendable {
    enum Kind: String, Sendable { case engine, speech, speakers }

    /// Also its folder's name, so a new version installs beside the old one rather than over it.
    var id: String
    var kind: Kind
    var title: String
    var files: [CTFile]
    /// Roughly what it takes on disk once installed (an archive unpacks to less than it downloads here, since most of it is skipped).
    var diskSize: Int64

    var downloadSize: Int64 { files.reduce(0) { $0 + $1.size } }
}

/// A speech-to-text model and the arguments sherpa-onnx needs for it.
nonisolated struct CTSpeechModel: Identifiable, Hashable, Sendable {
    enum Family: Sendable { case parakeet, whisper }

    var component: CTComponent
    var family: Family
    var label: String
    var detail: String
    var id: String { component.id }

    /// The model's options for `sherpa-onnx-vad-with-offline-asr`, its files in `folder`.
    func arguments(in folder: URL) -> [String] {
        let path = { (name: String) in folder.appending(path: name).path }
        switch family {
        case .parakeet:
            return ["--encoder=\(path("encoder.int8.onnx"))", "--decoder=\(path("decoder.int8.onnx"))",
                    "--joiner=\(path("joiner.int8.onnx"))", "--tokens=\(path("tokens.txt"))", "--model-type=nemo_transducer"]
        case .whisper:
            let prefix = component.files[0].name.components(separatedBy: "-encoder")[0]
            return ["--whisper-encoder=\(path("\(prefix)-encoder.int8.onnx"))", "--whisper-decoder=\(path("\(prefix)-decoder.int8.onnx"))",
                    "--tokens=\(path("\(prefix)-tokens.txt"))"]
        }
    }
}

nonisolated enum CTCatalog {
    static let engineVersion = "2.0.4"
    private static let github = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
    private static func hf(_ repo: String, _ revision: String, _ name: String) -> URL {
        URL(string: "https://huggingface.co/csukuangfj/\(repo)/resolve/\(revision)/\(name)")!
    }

    /// sherpa-onnx's command-line tools (only the two pm runs, and the one library they load), plus the voice-activity model that
    /// splits a recording into utterances.
    static let engine = CTComponent(
        id: "sherpa-onnx-\(engineVersion)", kind: .engine, title: "sherpa-onnx \(engineVersion)",
        files: [
            CTFile(name: "sherpa-onnx.tar.bz2",
                   url: URL(string: "\(github)/v\(engineVersion)/sherpa-onnx-v\(engineVersion)-osx-arm64-shared-no-tts.tar.bz2")!,
                   sha256: "3cc8adbcccd438e6246c830ad27dff1bae7606fe83353a0af513b4c920dda824", size: 30_081_908,
                   keep: ["bin/sherpa-onnx-vad-with-offline-asr", "bin/sherpa-onnx-offline-speaker-diarization", "lib/libonnxruntime.dylib"]),
            CTFile(name: "silero_vad.onnx", url: URL(string: "\(github)/asr-models/silero_vad.onnx")!,
                   sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6", size: 643_854),
        ],
        diskSize: 42_000_000)

    static let parakeet = CTSpeechModel(
        component: CTComponent(
            id: "parakeet-tdt-0.6b-v2-int8", kind: .speech, title: "Parakeet 0.6B (English)",
            files: [
                CTFile(name: "encoder.int8.onnx", url: hf("sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8", parakeetRevision, "encoder.int8.onnx"),
                       sha256: "92a10bd9c23936ea0566c29f963bc57c2a5df4261b6a8921c39abea66557ca8b", size: 652_282_309),
                CTFile(name: "decoder.int8.onnx", url: hf("sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8", parakeetRevision, "decoder.int8.onnx"),
                       sha256: "4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41", size: 7_257_753),
                CTFile(name: "joiner.int8.onnx", url: hf("sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8", parakeetRevision, "joiner.int8.onnx"),
                       sha256: "77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428", size: 1_739_080),
                CTFile(name: "tokens.txt", url: hf("sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8", parakeetRevision, "tokens.txt"),
                       sha256: "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d", size: 9_384),
            ],
            diskSize: 661_288_526),
        family: .parakeet, label: "Fast, English (Parakeet)", detail: "Recommended")
    private static let parakeetRevision = "84b478d541cdbf0c296a7ab5f1e20a6f8f998114"

    private static let whisperTokensSHA = "306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930"

    static let whisperSmall = CTSpeechModel(
        component: CTComponent(
            id: "whisper-small.en-int8", kind: .speech, title: "Whisper small.en",
            files: [
                CTFile(name: "small.en-encoder.int8.onnx", url: hf("sherpa-onnx-whisper-small.en", smallRevision, "small.en-encoder.int8.onnx"),
                       sha256: "8bdac288f369aa94ee2194059238c465ed82ea9d47ee8fa4a8c0a891873e462f", size: 112_442_483),
                CTFile(name: "small.en-decoder.int8.onnx", url: hf("sherpa-onnx-whisper-small.en", smallRevision, "small.en-decoder.int8.onnx"),
                       sha256: "710ccf890e10f3faa15f51ec346081a2723c9f3adb6e4da81c6573a5a6f877fb", size: 262_223_042),
                CTFile(name: "small.en-tokens.txt", url: hf("sherpa-onnx-whisper-small.en", smallRevision, "small.en-tokens.txt"),
                       sha256: whisperTokensSHA, size: 835_554),
            ],
            diskSize: 375_501_079),
        family: .whisper, label: "Whisper small.en", detail: "4× slower")
    private static let smallRevision = "d9533f69affd85061aee349af7fea5cb2996dbbe"

    static let whisperMedium = CTSpeechModel(
        component: CTComponent(
            id: "whisper-medium.en-int8", kind: .speech, title: "Whisper medium.en",
            files: [
                CTFile(name: "medium.en-encoder.int8.onnx", url: hf("sherpa-onnx-whisper-medium.en", mediumRevision, "medium.en-encoder.int8.onnx"),
                       sha256: "5a8e3a36619e0b67db9320eef3152db59d4b440f5ce0212d2c162a61b750bf80", size: 374_196_283),
                CTFile(name: "medium.en-decoder.int8.onnx", url: hf("sherpa-onnx-whisper-medium.en", mediumRevision, "medium.en-decoder.int8.onnx"),
                       sha256: "7303be339ed4e51f4ffb7ae84f3803b10cf8e67e1dcf8a98cb4d843f0dea0141", size: 571_055_161),
                CTFile(name: "medium.en-tokens.txt", url: hf("sherpa-onnx-whisper-medium.en", mediumRevision, "medium.en-tokens.txt"),
                       sha256: whisperTokensSHA, size: 835_554),
            ],
            diskSize: 946_086_998),
        family: .whisper, label: "Whisper medium.en, more accurate", detail: "slow")
    private static let mediumRevision = "251ab4521f354490e8f2c206fbd0b7f3f6b0a7ec"

    static let speechModels = [parakeet, whisperSmall, whisperMedium]

    static func speechModel(_ id: String) -> CTSpeechModel { speechModels.first { $0.id == id } ?? parakeet }

    /// pyannote's segmentation (who speaks when) and 3D-Speaker's CAM++ voice embedding (which voices are the same person).
    static let speakers = CTComponent(
        id: "speakers-pyannote3-campplus", kind: .speakers, title: "pyannote segmentation 3.0 and CAM++",
        files: [
            CTFile(name: "segmentation.onnx", url: hf("sherpa-onnx-pyannote-segmentation-3-0", "9403a6902bb58e3d5ae8c7e77c3422de279db2e0", "model.onnx"),
                   sha256: "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079", size: 5_992_913),
            CTFile(name: "embedding.onnx", url: URL(string: "\(github)/speaker-recongition-models/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx")!,
                   sha256: "98daf9bcf1c8abf3db374fec4c27a5eda7c58705bb3f180d057b085a72a88bb5", size: 29_596_979),
        ],
        diskSize: 35_589_892)

    static var all: [CTComponent] { [engine] + speechModels.map(\.component) + [speakers] }
}
#endif

#if os(macOS)
nonisolated enum CTFormat {
    /// "660 MB", "1.2 GB": decimal units, as Finder shows sizes.
    static func bytes(_ count: Int64) -> String {
        ByteCountFormatter.string(fromByteCount: count, countStyle: .file)
    }
}
#endif
