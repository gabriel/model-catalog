/// Optional comparison data for a published model. Parameter counts are in
/// billions, independent of the size of the downloaded file.
public struct LocalModelSpecs: Decodable, Equatable, Sendable {
    /// The catalog selects the score and its attribution together. Raw
    /// benchmark evidence below never supplies a missing catalog score.
    public struct CatalogScore: Decodable, Equatable, Sendable {
        public let points: Double
        public let source: String
        public let configuration: String
        public let asOf: String
        public let sourceURL: String

        private enum CodingKeys: String, CodingKey {
            case points, source, configuration
            case asOf = "as_of"
            case sourceURL = "source_url"
        }
    }

    /// The Hub reports one all-time total for all GGUF variants in a repository.
    public struct HuggingFaceDownloads: Decodable, Equatable, Sendable {
        public let allTime: UInt64
        public let asOf: String

        private enum CodingKeys: String, CodingKey {
            case allTime = "all_time"
            case asOf = "as_of"
        }
    }

    /// Published Intelligence Index for the named model and reasoning effort.
    public struct IntelligenceIndex: Decodable, Equatable, Sendable {
        public let model: String
        public let slug: String
        public let score: Double
        public let asOf: String

        private enum CodingKeys: String, CodingKey {
            case model, slug, score
            case asOf = "as_of"
        }
    }

    /// Epoch AI's estimate for the named base model, before GGUF quantization.
    public struct BaseECI: Decodable, Equatable, Sendable {
        public let model: String
        public let score: Double
        public let asOf: String

        private enum CodingKeys: String, CodingKey {
            case model, score
            case asOf = "as_of"
        }
    }

    /// Selected llama.cpp configurations from the Kingy Local AI Scoreboard.
    /// A missing file digest means these runs used other builds of this release.
    public struct KingyBenchmark: Decodable, Equatable, Sendable {
        public struct Measurement: Decodable, Equatable, Sendable {
            public let file: String
            public let hardware: String
            public let tested: String
            public let score: Double
            public let tokensPerSecond: Double

            private enum CodingKeys: String, CodingKey {
                case file, hardware, tested, score
                case tokensPerSecond = "tokens_per_second"
            }
        }

        public let edition: String
        public let fileSHA256: String?
        public let measurements: [Measurement]

        private enum CodingKeys: String, CodingKey {
            case edition, measurements
            case fileSHA256 = "file_sha256"
        }
    }

    public let version: String?
    public let parametersB: Double?
    public let activeParametersB: Double?
    public let catalogScore: CatalogScore?
    public let artificialAnalysis: IntelligenceIndex?
    public let baseECI: BaseECI?
    public let kingy: KingyBenchmark?
    public let huggingFaceDownloads: HuggingFaceDownloads?

    private enum CodingKeys: String, CodingKey {
        case version, kingy
        case parametersB = "parameters_b"
        case activeParametersB = "active_parameters_b"
        case catalogScore = "catalog_score"
        case artificialAnalysis = "artificial_analysis"
        case baseECI = "base_eci"
        case huggingFaceDownloads = "hugging_face_downloads"
    }
}

public struct KVCacheEstimate: Decodable, Equatable, Sendable {
    public let tokens: UInt32
    public let standardBytes: UInt64
    public let quantizedBytes: UInt64?

    private enum CodingKeys: String, CodingKey {
        case tokens
        case standardBytes = "standard_bytes"
        case quantizedBytes = "quantized_bytes"
    }
}

/// Observations for one GGUF on a named Mac configuration, independent of the
/// live memory budget, catalog estimate and streaming/cancellation checks.
public struct LocalModelVerification: Decodable, Equatable, Sendable {
    public struct Measurement: Decodable, Equatable, Sendable {
        public enum Cache: String, Decodable, Sendable {
            case standard
            case q8 = "q8_0"
        }

        public let app: String
        public let kvCache: Cache
        public let startAvailableGiB: Double
        public let minimumAvailableGiB: Double

        private enum CodingKeys: String, CodingKey {
            case app
            case kvCache = "kv_cache"
            case startAvailableGiB = "start_available_gib"
            case minimumAvailableGiB = "minimum_available_gib"
        }
    }

    public let machineID: String?
    public let chip: String
    public let memoryGB: Int
    public let verifiedAt: String
    public let contextTokens: UInt32
    public let measurements: [Measurement]

    public var minimumAvailableGiB: Double? { measurements.map(\.minimumAvailableGiB).min() }

    private enum CodingKeys: String, CodingKey {
        case chip, measurements
        case machineID = "machine_id"
        case memoryGB = "memory_gb"
        case verifiedAt = "verified_at"
        case contextTokens = "context_tokens"
    }
}

/// One Fritz run on this exact pin. Only the three conversation tasks in
/// the December suite are comparable across chat hosts. The other two
/// require file tools. New suites need their own interpretation.
public struct LocalModelEvaluation: Decodable, Equatable, Sendable {
    public let suite: String
    private let passed: Set<String>

    public var chatChecksPassed: Int? {
        guard suite == "2026-12-14" else { return nil }
        return passed.intersection(["handoff", "revision", "departure"]).count
    }
}
