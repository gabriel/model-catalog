import Foundation
import ModelCatalog
import ModelCatalogTypes
import XCTest

final class ModelCatalogTests: XCTestCase {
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
        XCTAssertEqual(pin.local_evaluation?.chatChecksPassed, 3)
        let run = try XCTUnwrap(pin.hardware_verifications?.first)
        XCTAssertEqual(run.chip, "Apple M2 Pro")
        XCTAssertEqual(run.minimumAvailableGiB, 3.38)
        XCTAssertEqual(run.contextTokens, 32_768)
        XCTAssertEqual(pin.kv_cache_estimate?.tokens, 8_192)
        XCTAssertTrue(run.measurements.contains { $0.app == "Hancho" && $0.kvCache == .q8 })
    }
}
