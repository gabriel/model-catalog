import CryptoKit
import Foundation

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
