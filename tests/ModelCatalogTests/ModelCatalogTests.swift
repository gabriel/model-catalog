import Foundation
import ModelCatalog
import ModelCatalogTypes
import SQLite3
import XCTest

final class ModelCatalogTests: XCTestCase {
    func testSQLiteResourceIsTheReleaseCandidateAndSupportsDirectQueries() throws {
        let url = try PinnedCatalog.databaseURL()
        if let directory = ProcessInfo.processInfo.environment["CATALOG_FEED_DIR"] {
            let candidate = URL(fileURLWithPath: directory).appendingPathComponent("catalog-v2.sqlite")
            XCTAssertEqual(try Data(contentsOf: url), try Data(contentsOf: candidate))
        }

        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        XCTAssertEqual(sqlite3_open_v2(url.path, &db, SQLITE_OPEN_READONLY, nil), SQLITE_OK)
        XCTAssertEqual(sqlite3_db_readonly(db, "main"), 1)
        func query(_ sql: String) throws -> Int {
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            XCTAssertEqual(sqlite3_prepare_v2(db, sql, -1, &statement, nil), SQLITE_OK)
            XCTAssertEqual(sqlite3_step(statement), SQLITE_ROW)
            return Int(sqlite3_column_int64(statement, 0))
        }
        struct Header: Decodable { let catalog_version: Int }
        XCTAssertEqual(try query("PRAGMA user_version"), 2)
        XCTAssertEqual(try query("SELECT catalog_version FROM catalog"), try PinnedCatalog.decode(Header.self).catalog_version)
        XCTAssertEqual(try query("SELECT file_count FROM chat_downloads WHERE id='qwen4-35b-a3b-ud-q4_k_xl'"), 2)
        XCTAssertGreaterThan(try query("SELECT count(*) FROM provider_verifications"), 0)
    }

    func testChatEvidenceExcludesFileTasksAndDoesNotScoreAnUnknownSuite() throws {
        func result(_ json: String) throws -> Int? {
            try JSONDecoder().decode(LocalModelEvaluation.self, from: Data(json.utf8)).chatChecksPassed
        }
        XCTAssertEqual(try result(#"{"suite":"2026-12-14","passed":["handoff","lookup","repair","handoff"]}"#), 1)
        XCTAssertEqual(try result(#"{"suite":"2026-12-14","passed":[]}"#), 0)
        XCTAssertNil(try result(#"{"suite":"future","passed":["revision"]}"#))
    }

    func testPinnedResourceDecodesUsingTheTypesSharedByBothHosts() throws {
        struct Snapshot: Decodable {
            struct Group: Decodable {
                struct Pin: Decodable {
                    let id: String
                    let file: String?
                    let sha256: String?
                    let model_specs: LocalModelSpecs?
                    let quantization: String?
                    let local_evaluation: LocalModelEvaluation?
                    let kv_cache_estimate: KVCacheEstimate?
                    let hardware_verifications: [LocalModelVerification]?
                }
                let models: [Pin]
            }
            let catalog_version: Int
            let local_chat: Group
        }
        let snapshot = try PinnedCatalog.decode(Snapshot.self)
        XCTAssertGreaterThan(snapshot.catalog_version, 0)
        let pin = try XCTUnwrap(snapshot.local_chat.models.first { $0.id == "qwen4-35b-a3b-iq3_xxs" })
        let specs = try XCTUnwrap(pin.model_specs)
        let score = try XCTUnwrap(specs.catalogScore)
        XCTAssertEqual(score.points, 24)
        XCTAssertEqual(score.source, "Artificial Analysis Intelligence Index")
        XCTAssertEqual(score.configuration, "Qwen4 35B A3B (Xhigh)")
        XCTAssertEqual(score.sourceURL, "https://artificialanalysis.ai/models/qwen4-35b-a3b")
        XCTAssertEqual(specs.artificialAnalysis?.score, 24)
        XCTAssertEqual(specs.artificialAnalysis?.model, "Qwen4 35B A3B (Xhigh)")
        XCTAssertEqual(specs.version, "4")
        XCTAssertEqual(specs.parametersB, 35)
        XCTAssertEqual(specs.activeParametersB, 3)
        XCTAssertEqual(specs.baseECI?.model, "Qwen4-35B-A3B")
        XCTAssertEqual(pin.quantization, "IQ3_XXS")
        let downloads = try XCTUnwrap(specs.huggingFaceDownloads)
        XCTAssertGreaterThan(downloads.allTime, 0)
        XCTAssertNotNil(ISO8601DateFormatter().date(from: downloads.asOf + "T00:00:00Z"))
        let older = try JSONDecoder().decode(LocalModelSpecs.self, from: Data("{}".utf8))
        XCTAssertNil(older.catalogScore)
        XCTAssertNil(older.huggingFaceDownloads)
        let comparison = try XCTUnwrap(specs.kingy)
        XCTAssertNil(comparison.fileSHA256)
        XCTAssertEqual(comparison.measurements.map(\.score), [96.5, 95.7])
        XCTAssertEqual(comparison.measurements.map(\.tokensPerSecond), [47.9, 55.8])
        let exact = try XCTUnwrap(snapshot.local_chat.models.first { $0.id == "qwen3.8-27b-ud-q4_k_m" })
        XCTAssertEqual(exact.quantization, "UD-Q4_K_M")
        XCTAssertEqual(exact.model_specs?.kingy?.fileSHA256, try XCTUnwrap(exact.sha256))
        XCTAssertEqual(exact.model_specs?.kingy?.measurements.first?.score, 93)
        XCTAssertNil(exact.model_specs?.catalogScore)
        let tuned = try XCTUnwrap(snapshot.local_chat.models.first { $0.id == "gguf-2f60415c7d53ee5e" })
        XCTAssertNil(tuned.model_specs?.baseECI, "A fine-tune has no independent result for this base model")
        XCTAssertNil(tuned.model_specs?.kingy)
        for entry in snapshot.local_chat.models {
            guard let model = entry.model_specs else { continue }
            if let benchmark = model.kingy {
                XCTAssertFalse(benchmark.measurements.isEmpty, entry.id)
                XCTAssertTrue(benchmark.edition.hasPrefix("v2-js0.3-"), entry.id)
                if let digest = benchmark.fileSHA256 {
                    XCTAssertEqual(digest, entry.sha256, entry.id)
                }
                for run in benchmark.measurements {
                    XCTAssertEqual(run.file == entry.file, benchmark.fileSHA256 != nil, entry.id)
                    XCTAssertTrue((0...100).contains(run.score) && run.tokensPerSecond > 0, entry.id)
                    XCTAssertFalse(run.hardware.isEmpty || run.tested.isEmpty, entry.id)
                }
            }
            if let active = model.activeParametersB, let total = model.parametersB {
                XCTAssertTrue(active > 0 && active <= total, entry.id)
            }
        }
        XCTAssertEqual(pin.local_evaluation?.chatChecksPassed, 3)
        let run = try XCTUnwrap(pin.hardware_verifications?.first)
        XCTAssertNil(run.machineID)
        // Another Mac with the same hardware can supply the lowest reading for this day.
        let checked = try XCTUnwrap(pin.hardware_verifications?.first {
            $0.chip == "Apple M2 Pro" && $0.memoryGB == 32 && $0.verifiedAt == "2026-12-30"
                && $0.contextTokens == 32_768 && $0.measurements.contains { $0.app == "Hancho" && $0.kvCache == .q8 }
        })
        XCTAssertFalse(try XCTUnwrap(checked.machineID).isEmpty)
        if snapshot.catalog_version == 58 {
            XCTAssertEqual(checked.machineID, "hancho-mac-01")
        }
        XCTAssertEqual(run.chip, "Apple M2 Pro")
        XCTAssertEqual(run.minimumAvailableGiB, 3.38)
        XCTAssertEqual(run.contextTokens, 32_768)
        XCTAssertEqual(pin.kv_cache_estimate?.tokens, 8_192)
        XCTAssertTrue(run.measurements.contains { $0.app == "Hancho" && $0.kvCache == .q8 })
    }
}
