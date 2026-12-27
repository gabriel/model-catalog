/// Published model sizes in billions of parameters, independent of the size
/// of the downloaded file. New or imported weights may lack these fields.
public struct LocalModelSpecs: Decodable, Equatable, Sendable {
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

    public let version: String?
    public let parametersB: Double?
    public let activeParametersB: Double?
    public let baseECI: BaseECI?

    private enum CodingKeys: String, CodingKey {
        case version
        case parametersB = "parameters_b"
        case activeParametersB = "active_parameters_b"
        case baseECI = "base_eci"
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

    public let chip: String
    public let memoryGB: Int
    public let verifiedAt: String
    public let contextTokens: UInt32
    public let measurements: [Measurement]

    public var minimumAvailableGiB: Double? { measurements.map(\.minimumAvailableGiB).min() }

    private enum CodingKeys: String, CodingKey {
        case chip, measurements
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
