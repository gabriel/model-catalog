import Foundation
import SQLite3

/// The reviewed snapshot bundled at the Swift package revision selected by the host.
public enum PinnedCatalog {
    /// Open this resource with SQLITE_OPEN_READONLY. It contains no model weights.
    public static func databaseURL() throws -> URL {
        guard let url = Bundle.module.url(forResource: "catalog-v2", withExtension: "sqlite") else {
            throw URLError(.fileDoesNotExist)
        }
        return url
    }

    // Keep the v1 decoder available during the transition. Clients querying
    // the SQLite file directly never materialize the full JSON document.
    private static let snapshot = Result {
        guard let queryURL = Bundle.module.url(forResource: "v1", withExtension: "sql") else {
            throw URLError(.fileDoesNotExist)
        }
        let query = try String(contentsOf: queryURL, encoding: .utf8)
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(try databaseURL().path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else {
            throw URLError(.cannotOpenFile)
        }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(db, query, -1, &statement, nil) == SQLITE_OK,
              sqlite3_step(statement) == SQLITE_ROW,
              let bytes = sqlite3_column_text(statement, 0) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, 0)))
    }

    /// Compatibility projection for callers that still decode schema 1.
    public static func data() throws -> Data {
        try snapshot.get()
    }

    public static func decode<T: Decodable>(_ type: T.Type) throws -> T {
        try JSONDecoder().decode(type, from: data())
    }
}
