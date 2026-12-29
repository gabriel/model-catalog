import Foundation
import ModelCatalogUpdates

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
        try CatalogDatabase.projection(at: databaseURL())
    }

    /// Compatibility projection for callers that still decode schema 1.
    public static func data() throws -> Data {
        try snapshot.get()
    }

    public static func decode<T: Decodable>(_ type: T.Type) throws -> T {
        try JSONDecoder().decode(type, from: data())
    }
}
