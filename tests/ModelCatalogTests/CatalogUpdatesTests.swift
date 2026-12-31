import CryptoKit
import Foundation
import SQLite3
import ModelCatalog
@testable import ModelCatalogUpdates
import XCTest

private actor Requests {
    var count = 0
    func record() { count += 1 }
}

final class CatalogUpdatesTests: XCTestCase {
    private let key = Curve25519.Signing.PrivateKey()
    private var cache: URL { root.appendingPathComponent("catalog.signed") }
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

    override func tearDownWithError() throws {
        if FileManager.default.fileExists(atPath: root.path) {
            try FileManager.default.removeItem(at: root)
        }
    }

    private func signed(_ version: Int, schema: Int = 2, edit: String = "") throws -> Data {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let path = root.appendingPathComponent(UUID().uuidString)
        try FileManager.default.copyItem(at: PinnedCatalog.databaseURL(), to: path)
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open(path.path, &db) == SQLITE_OK,
              sqlite3_exec(db, "PRAGMA user_version=\(schema); UPDATE catalog SET catalog_version=\(version); \(edit)",
                           nil, nil, nil) == SQLITE_OK else { throw CatalogUpdateError.incompatible }
        let body = try Data(contentsOf: path)
        return try key.signature(for: body) + body
    }

    func testUpgradeSkipsOlderAuthenticatedCachesBeforeReadingNewViews() throws {
        let updates = CatalogUpdates(app: .fritz, cacheURL: cache, key: key.publicKey.rawRepresentation) { _ in nil }
        try signed(55, edit: "DROP VIEW catalog_scores").write(to: cache)
        XCTAssertNil(try updates.cached(after: 56))
        XCTAssertThrowsError(try updates.cached(after: 54))
    }

    func testBothAppProjectionsMatchPublishedV1Inventories() throws {
        guard let directory = ProcessInfo.processInfo.environment["CATALOG_FEED_DIR"] else {
            throw XCTSkip("Set CATALOG_FEED_DIR to compare release artifacts")
        }
        let root = URL(fileURLWithPath: directory)
        let body = try Data(contentsOf: root.appendingPathComponent("catalog-v2.sqlite"))
        let bytes = try key.signature(for: body) + body
        for app in [CatalogApp.fritz, .hancho] {
            let release = try CatalogRelease(bytes, app: app, publicKey: key.publicKey.rawRepresentation)
            let feed = try Data(contentsOf: root.appendingPathComponent("\(app.rawValue)-v1.json"))
            let expected = try XCTUnwrap(JSONSerialization.jsonObject(with: feed) as? NSDictionary)
            let actual = try XCTUnwrap(JSONSerialization.jsonObject(with: release.data) as? NSDictionary)
            let legacy = try XCTUnwrap(actual.mutableCopy() as? NSMutableDictionary)
            if app == .hancho {
                let pins = try XCTUnwrap(legacy["checkpoints"] as? [[String: Any]])
                XCTAssertEqual(Set(pins.compactMap { $0["format"] as? String }), ["MLX", "Safetensors"])
                legacy.removeObject(forKey: "checkpoints")
            }
            XCTAssertTrue(legacy.isEqual(expected), app.rawValue)
        }
    }

    func testSignedCheckpointChangesSurviveOfflineReload() throws {
        let bytes = try signed(100, edit: "UPDATE checkpoints SET name='Updated' WHERE format='MLX'")
        try bytes.write(to: cache)
        let updates = CatalogUpdates(app: .hancho, cacheURL: cache, key: key.publicKey.rawRepresentation) { _ in nil }
        let release = try XCTUnwrap(updates.cached(after: 99))
        let data = try XCTUnwrap(JSONSerialization.jsonObject(with: release.data) as? [String: Any])
        let pins = try XCTUnwrap(data["checkpoints"] as? [[String: Any]])
        XCTAssertTrue(pins.contains { $0["name"] as? String == "Updated" })
        for pin in pins {
            let files = try XCTUnwrap(pin["files"] as? [[String: Any]])
            let shards = try XCTUnwrap(pin["shards"] as? [[String: Any]])
            XCTAssertFalse(files.isEmpty)
            XCTAssertEqual(files.count, shards.count)
        }
        XCTAssertNil(try updates.cached(after: 100))
    }

    func testDatabaseSignaturesCoverTheExactSQLiteBytes() throws {
        var bytes = try Data(contentsOf: PinnedCatalog.databaseURL())
        let signature = try key.signature(for: bytes)
        func check(_ data: Data, _ signature: Data) throws {
            try CatalogDatabase.verifySignature(for: data, signature: signature, publicKey: key.publicKey.rawRepresentation)
        }
        XCTAssertNoThrow(try check(bytes, signature))
        XCTAssertThrowsError(try CatalogDatabase.verifySignature(for: bytes, signature: signature))
        bytes[bytes.count - 1] ^= 1
        XCTAssertThrowsError(try check(bytes, signature))
        bytes[63] = 3
        XCTAssertThrowsError(try check(bytes, key.signature(for: bytes)))
        let json = Data("{}".utf8)
        XCTAssertThrowsError(try check(json, key.signature(for: json)))
    }

    func testConcurrentChecksCommitOnceAndReopenOffline() async throws {
        let requests = Requests()
        let payload = try signed(45)
        let updates = CatalogUpdates(app: .hancho, cacheURL: cache, key: key.publicKey.rawRepresentation) { request in
            XCTAssertEqual(request.url?.absoluteString, "https://hancho.app/catalog/v2.sqlite")
            XCTAssertNil(request.value(forHTTPHeaderField: "If-None-Match"))
            await requests.record()
            return payload
        }
        XCTAssertNil(try updates.cached(after: 44))
        async let first = updates.check(after: 44, current: nil)
        async let second = updates.check(after: 44, current: nil)
        let responses = try await [first, second].compactMap { $0 }
        let release = try XCTUnwrap(responses.first)
        let count = await requests.count
        XCTAssertEqual(count, 1)
        XCTAssertEqual(release.version, 45)
        XCTAssertEqual(release.signedData, payload)
        XCTAssertNil(try updates.cached(after: 44))
        try await updates.save(release)
        let cached = try XCTUnwrap(updates.cached(after: 44))
        XCTAssertEqual(cached.data, release.data)
        XCTAssertNil(try updates.cached(after: 45))
        let revalidate = CatalogUpdates(app: .hancho, cacheURL: cache, key: key.publicKey.rawRepresentation) { request in
            XCTAssertEqual(request.value(forHTTPHeaderField: "If-None-Match"), cached.etag)
            return nil
        }
        let result = try await revalidate.check(after: 44, current: cached)
        XCTAssertNil(result)
    }

    func testManualRefreshRevalidatesDuringCooldownAndKeepsAutomaticBackoff() async throws {
        let requests = Requests()
        let current = try CatalogRelease(signed(45), app: .hancho, publicKey: key.publicKey.rawRepresentation)
        let newer = try signed(46)
        let updates = CatalogUpdates(app: .hancho, cacheURL: cache, key: key.publicKey.rawRepresentation) { request in
            XCTAssertEqual(request.value(forHTTPHeaderField: "If-None-Match"), current.etag)
            await requests.record()
            return await requests.count == 1 ? nil : newer
        }
        let unchanged = try await updates.check(after: 45, current: current)
        XCTAssertNil(unchanged)
        let automatic = try await updates.check(after: 45, current: current)
        XCTAssertNil(automatic)
        let release = try await updates.check(after: 45, current: current, manual: true)
        XCTAssertEqual(release?.version, 46)
        let count = await requests.count
        XCTAssertEqual(count, 2)
    }

    func testTamperingUnsupportedSchemaAndRollbackCannotReplaceTheGoodCopy() async throws {
        let good = try signed(46)
        let publicKey = key.publicKey.rawRepresentation
        let old = try CatalogRelease(good, app: .fritz, publicKey: publicKey)
        let file = cache
        let updates = CatalogUpdates(app: .fritz, cacheURL: file, key: publicKey) { _ in good }
        try await updates.save(old)
        var changed = good
        changed[70] ^= 1
        for payload in [changed, Data(), try signed(47, schema: 3),
                        try signed(45), Data(count: CatalogRelease.maxBody + 65)] {
            let failing = CatalogUpdates(app: .fritz, cacheURL: file, key: publicKey) { request in
                XCTAssertEqual(request.url?.absoluteString, "https://getfritz.app/catalog/v2.sqlite")
                return payload
            }
            do {
                _ = try await failing.check(after: 44, current: old)
                XCTFail("Accepted an invalid update")
            } catch { XCTAssertTrue(error is CatalogUpdateError) }
            XCTAssertEqual(try failing.cached(after: 44)?.signedData, good)
        }
        let newer = try CatalogRelease(signed(47), app: .fritz, publicKey: publicKey)
        try await updates.save(newer, staging: true)
        XCTAssertEqual(try updates.cached(after: 44)?.version, 46)
        XCTAssertEqual(try Data(contentsOf: cache.appendingPathExtension("pending")), newer.signedData)
        try await updates.save(newer)
        do {
            try await updates.save(old)
            XCTFail("A late response replaced a newer release")
        } catch CatalogUpdateError.stale {}
        XCTAssertEqual(try updates.cached(after: 44)?.version, 47)
        try changed.write(to: cache)
        XCTAssertThrowsError(try updates.cached(after: 44))
        XCTAssertThrowsError(try CatalogRelease(good, app: .fritz, publicKey: CatalogRelease.publicKey()))
    }

    func testUnavailableServiceKeepsTheOfflineCatalogAndBacksOff() async throws {
        let requests = Requests()
        let updates = CatalogUpdates(app: .hancho, cacheURL: cache, key: key.publicKey.rawRepresentation) { _ in
            await requests.record()
            throw URLError(.notConnectedToInternet)
        }
        let release = try CatalogRelease(signed(45), app: .hancho, publicKey: key.publicKey.rawRepresentation)
        try await updates.save(release)
        do {
            _ = try await updates.check(after: 44, current: release)
            XCTFail("Expected offline error")
        } catch let error as URLError { XCTAssertEqual(error.code, .notConnectedToInternet) }
        let retry = try await updates.check(after: 44, current: release)
        XCTAssertNil(retry)
        do {
            _ = try await updates.check(after: 44, current: release, manual: true)
            XCTFail("Expected a manual retry while offline")
        } catch let error as URLError { XCTAssertEqual(error.code, .notConnectedToInternet) }
        let count = await requests.count
        XCTAssertEqual(count, 2)
        XCTAssertEqual(try updates.cached(after: 44)?.version, 45)
    }
}
