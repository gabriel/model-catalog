import Foundation
import ModelCatalog
import ModelCatalogTypes
import XCTest

/// Keep the field types understood by the first v1 readers (Fritz #402 and
/// Hancho #12) even when the latest clients can decode more. New optional
/// keys are fine. Incompatible values belong in a later feed version.
final class NativeV1CompatibilityTests: XCTestCase {
    private enum Effort: String, Decodable { case none, on, minimal, low, medium, high, xhigh, max }
    private struct Reasoning: Decodable {
        let type: String
        let tags: [String]?
        let values: [Effort]?
        let `default`: Effort?
    }

    private struct Pin: Decodable {
        struct File: Decodable { let url: URL }
        struct Limits: Decodable { let input, context: UInt32? }
        struct Score: Decodable { let points: Int; let configuration: String; let source_url: URL }

        let id, name, family: String
        let size: UInt64
        let memory_gb: Int
        let file, category, repository, engine, revision, entry_file: String?
        let context: UInt32?
        let license_url: URL?
        let benchmark_score: Score?
        let limit: Limits?
        let status, ollama_tag, ollama_library_id, release_date, description: String?
        let reasoning, runtime_verified, abliterated, archived: Bool?
        let capabilities: [String]?
        let capability_tests: [String: Bool]?
        let reasoning_options: [Reasoning]?
        let files: [File]?
        let disk_backed_weight_bytes: UInt64?
        let quantized_kv_cache_recommended_through_gb: Int?
        let kv_cache_estimate: KVCacheEstimate?
        let hardware_verifications: [LocalModelVerification]?
        let local_evaluation: LocalModelEvaluation?
    }

    private struct Listing: Decodable {
        struct Variant: Decodable {
            let tag: String
            let download_sizes: [String]
            let context_window: String?
            let inputs: [String]?
        }
        let id, name, family: String
        let capabilities: [String]
        let description, release_date, repository, ollama_tag: String?
        let reasoning: Bool?
        let reasoning_options: [Reasoning]?
        let reference_variant: Variant?
    }

    private struct Remote: Decodable {
        struct Rates: Decodable {
            let input, output: Double
            let cache_read, cache_write: Double?
        }
        struct Tier: Decodable {
            struct Threshold: Decodable { let type: String; let size: UInt64? }
            let tier: Threshold
            let input, output: Double
            let cache_read, cache_write: Double?
        }
        struct Cost: Decodable {
            let input, output: Double
            let cache_read, cache_write: Double?
            let tiers: [Tier]?
            let context_over_200k: Rates?
        }
        let id: String
        let name, description, repository, ollama_tag: String?
        let reasoning: Bool?
        let capabilities: [String]?
        let reasoning_options: [Reasoning]?
        let cost: Cost?
    }

    private struct Reviewed: Decodable {
        enum Speed: String, Decodable { case standard, priority, flex }
        enum Status: String, Decodable { case active, deprecated, retired }
        // Both readers require the key even when a model uses a null default.
        struct Default: Decodable {
            let value: Effort?
            init(from decoder: any Decoder) throws {
                let container = try decoder.singleValueContainer()
                value = container.decodeNil() ? nil : try container.decode(Effort.self)
            }
        }
        struct Entry: Decodable {
            let displayName: String
            let speeds: [Speed]
            let defaultSpeed: Speed
            let reasoningEfforts: [Effort]
            let defaultReasoning: Default
            let status: Status
        }
        let schemaVersion, revision: Int
        let models: [String: Entry]
    }

    private struct Inventory<Row: Decodable>: Decodable { let models: [Row] }
    private struct Fritz: Decodable {
        struct Provider: Decodable { let models: [String: Remote] }
        struct Info: Decodable { let providers: [String: Provider] }
        let catalog_version: Int
        let local_chat, local_decision: Inventory<Pin>
        let ollama_local: Inventory<Listing>
        let remote_decision: [String: Remote]
        let model_info: Info
        let reviewed_openai: Reviewed
    }

    func testBothNativeArtifactsAreReadableByV1Clients() throws {
        guard let path = ProcessInfo.processInfo.environment["CATALOG_FEED_DIR"] else {
            throw XCTSkip("Run npm run build and set CATALOG_FEED_DIR to dist to check release artifacts")
        }
        func read<T: Decodable>(_ name: String, _ type: T.Type) throws -> T {
            let bytes = try Data(contentsOf: URL(fileURLWithPath: path).appendingPathComponent(name))
            XCTAssertLessThanOrEqual(bytes.count, 8 * 1024 * 1024, name)
            return try JSONDecoder().decode(type, from: bytes)
        }

        let fritz = try read("fritz-v1.json", Fritz.self)
        let hancho = try read("hancho-v1.json", Inventory<Pin>.self)
        struct Version: Decodable { let catalog_version: Int }
        let version = try PinnedCatalog.decode(Version.self).catalog_version
        XCTAssertEqual(fritz.catalog_version, version)
        XCTAssertEqual(try read("hancho-v1.json", Version.self).catalog_version, version)
        XCTAssertFalse(hancho.models.isEmpty)
        let evaluations = Dictionary(uniqueKeysWithValues: fritz.local_chat.models.map { ($0.id, $0.local_evaluation) })
        for pin in hancho.models {
            XCTAssertEqual(pin.local_evaluation, try XCTUnwrap(evaluations[pin.id]), pin.id)
            XCTAssertNotNil(pin.file, pin.id)
            XCTAssertNotNil(pin.context, pin.id)
        }
        for (rows, category) in [(fritz.local_chat.models, "llm"), (fritz.local_decision.models, "decision")] {
            XCTAssertFalse(rows.isEmpty)
            for pin in rows {
                XCTAssertEqual(pin.category, category, pin.id)
                XCTAssertNotNil(pin.license_url, pin.id)
                XCTAssertNotNil(pin.revision, pin.id)
            }
        }
        let listings = fritz.ollama_local.models.map(\.id)
        XCTAssertEqual(listings.count, Set(listings).count)
        for key in ["jev", "openai-decisions"] {
            let model = try XCTUnwrap(fritz.remote_decision[key])
            XCTAssertFalse(model.id.isEmpty)
            XCTAssertFalse(try XCTUnwrap(model.name).isEmpty)
        }
        XCTAssertTrue(fritz.model_info.providers.values.contains { !$0.models.isEmpty })
        let reviewed = fritz.reviewed_openai
        XCTAssertEqual(reviewed.schemaVersion, 1)
        XCTAssertGreaterThan(reviewed.revision, 0)
        XCTAssertFalse(reviewed.models.isEmpty)
        for (id, model) in reviewed.models {
            XCTAssertFalse(model.displayName.isEmpty, id)
            XCTAssertTrue(model.speeds.contains(model.defaultSpeed), id)
            XCTAssertFalse(model.reasoningEfforts.contains(.on), id)
            XCTAssertTrue(model.defaultReasoning.value.map(model.reasoningEfforts.contains) ?? model.reasoningEfforts.isEmpty, id)
        }
    }

    func testForwardCompatibleFieldsAndIncompatibleOptions() throws {
        let future = #"{"id":"future","new_metadata":true,"reasoning_options":[{"type":"levels","default":"ultra"}]}"#
        let decoder = JSONDecoder()
        XCTAssertThrowsError(try decoder.decode(Remote.self, from: Data(future.utf8)))
        let compatible = future.replacingOccurrences(of: "ultra", with: "high")
        XCTAssertNoThrow(try decoder.decode(Remote.self, from: Data(compatible.utf8)))
        let reviewed = #"{"displayName":"Example","speeds":["standard"],"defaultSpeed":"standard","reasoningEfforts":[],"status":"active","defaultReasoning":null}"#
        XCTAssertNoThrow(try decoder.decode(Reviewed.Entry.self, from: Data(reviewed.utf8)))
        let missing = reviewed.replacingOccurrences(of: #","defaultReasoning":null"#, with: "")
        XCTAssertThrowsError(try decoder.decode(Reviewed.Entry.self, from: Data(missing.utf8)))
    }
}
