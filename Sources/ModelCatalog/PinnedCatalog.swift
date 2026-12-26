import Foundation

/// The reviewed snapshot bundled at the Swift package revision selected by the host.
public enum PinnedCatalog {
    private static let snapshot = Result {
        guard let url = Bundle.module.url(forResource: "ModelCatalog", withExtension: "json") else {
            throw URLError(.fileDoesNotExist)
        }
        return try Data(contentsOf: url)
    }

    public static func data() throws -> Data {
        try snapshot.get()
    }

    public static func decode<T: Decodable>(_ type: T.Type) throws -> T {
        try JSONDecoder().decode(type, from: data())
    }
}
