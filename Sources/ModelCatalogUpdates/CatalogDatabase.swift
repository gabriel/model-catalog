import CryptoKit
import Foundation
import SQLite3

/// Authentication for the shared v2 file. Keep the detached signature outside
/// the database so the original bytes can be opened directly by SQLite.
public enum CatalogDatabase {
    /// Call before opening a downloaded or cached database. Then check
    /// catalog.catalog_version against the bundled and last accepted versions.
    public static func verifySignature(for database: Data, signature: Data) throws {
        try verifySignature(for: database, signature: signature, publicKey: CatalogRelease.publicKey())
    }

    static func verifySignature(for database: Data, signature: Data, publicKey: Data) throws {
        guard database.count <= CatalogRelease.maxBody else { throw CatalogUpdateError.tooLarge }
        let key = try Curve25519.Signing.PublicKey(rawRepresentation: publicKey)
        guard signature.count == 64, key.isValidSignature(signature, for: database) else {
            throw CatalogUpdateError.invalidSignature
        }
        guard database.starts(with: "SQLite format 3\0".utf8),
              database.dropFirst(60).starts(with: [0, 0, 0, 2]),
              database.dropFirst(68).starts(with: "MCAT".utf8) else {
            throw CatalogUpdateError.incompatible
        }
    }
}

extension CatalogDatabase {
    private static func resource(_ name: String, _ ext: String = "sql") throws -> String {
        guard let url = Bundle.module.url(forResource: name, withExtension: ext) else {
            throw URLError(.fileDoesNotExist)
        }
        return try String(contentsOf: url, encoding: .utf8)
    }

    private static func query(_ db: OpaquePointer, _ sql: String, _ arguments: [String] = []) throws -> String {
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else {
            throw CatalogUpdateError.incompatible
        }
        for (index, value) in arguments.enumerated() {
            let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
            guard sqlite3_bind_text(statement, Int32(index + 1), value, -1, transient) == SQLITE_OK else {
                throw CatalogUpdateError.incompatible
            }
        }
        guard sqlite3_step(statement) == SQLITE_ROW, let text = sqlite3_column_text(statement, 0) else {
            throw CatalogUpdateError.incompatible
        }
        return String(cString: text)
    }

    package static func projection(at url: URL) throws -> Data {
        var handle: OpaquePointer?
        defer { sqlite3_close(handle) }
        guard sqlite3_open_v2(url.path, &handle, SQLITE_OPEN_READONLY, nil) == SQLITE_OK,
              let db = handle else { throw URLError(.cannotOpenFile) }
        return Data(try query(db, resource("v1")).utf8)
    }

    // Keep the verified bytes alive through sqlite3_close. No mutable path or
    // sidecar files can change the snapshot between verification and use.
    static func projection(of bytes: Data, for app: CatalogApp, after baseline: Int = 0) throws -> Data {
        var buffer = bytes
        return try buffer.withUnsafeMutableBytes { raw in
            var handle: OpaquePointer?
            defer { sqlite3_close(handle) }
            let count = Int64(raw.count)
            guard sqlite3_open(":memory:", &handle) == SQLITE_OK, let db = handle,
                  sqlite3_deserialize(db, "main", raw.bindMemory(to: UInt8.self).baseAddress,
                                      count, count, UInt32(SQLITE_DESERIALIZE_READONLY)) == SQLITE_OK,
                  sqlite3_exec(db, "PRAGMA trusted_schema=OFF; PRAGMA query_only=ON", nil, nil, nil) == SQLITE_OK
            else { throw CatalogUpdateError.incompatible }
            // A signed cache from before an app upgrade can predate the views
            // the new reader uses. Check the stable version row first.
            let sql = "SELECT catalog_version FROM catalog WHERE schema_version=2 AND catalog_version>0"
            guard let version = Int(try query(db, sql)) else { throw CatalogUpdateError.incompatible }
            guard version > baseline else { throw CatalogUpdateError.stale }
            let snapshot = try query(db, resource("v1"))
            let native = try query(db, resource("native"), [snapshot, app.rawValue, resource("chat-fields", "json")])
            return Data(native.utf8)
        }
    }
}
