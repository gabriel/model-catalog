import CryptoKit
import Foundation

public enum CatalogApp: String, Sendable {
    case fritz, hancho

    var endpoint: URL {
        let host = self == .fritz ? "getfritz.app" : "hancho.app"
        return URL(string: "https://\(host)/catalog/v2.sqlite")!
    }
}

public enum CatalogUpdateError: LocalizedError {
    case invalidSignature, incompatible, tooLarge, stale

    public var errorDescription: String? {
        switch self {
        case .invalidSignature: "The model catalog signature is invalid."
        case .incompatible: "This model catalog is incompatible with this app."
        case .tooLarge: "The model catalog exceeds the size limit."
        case .stale: "A newer model catalog is already installed."
        }
    }
}

/// Only signed releases reach a host. Both Rust and Swift check the same bytes
/// again when reopening a file. No local path, key or ETag is taken from a feed.
public struct CatalogRelease: Sendable {
    public let version: Int
    public let app: CatalogApp
    public let signedData: Data
    /// Typed host input derived from the verified SQLite snapshot.
    public let data: Data
    public let etag: String
    static let maxBody = 8 * 1024 * 1024

    private struct Header: Decodable {
        let native_schema: Int
        let native_feed: String
        let catalog_version: Int
    }

    static func publicKey() throws -> Data {
        guard let url = Bundle.module.url(forResource: "catalog-key", withExtension: "bin") else {
            throw CatalogUpdateError.invalidSignature
        }
        return try Data(contentsOf: url)
    }

    init(_ signed: Data, app: CatalogApp, publicKey: Data, after baseline: Int = 0) throws {
        guard signed.count <= Self.maxBody + 64 else { throw CatalogUpdateError.tooLarge }
        let body = signed.dropFirst(64)
        try CatalogDatabase.verifySignature(for: body, signature: signed.prefix(64), publicKey: publicKey)
        data = try CatalogDatabase.projection(of: body, for: app, after: baseline)
        let header = try JSONDecoder().decode(Header.self, from: data)
        guard header.native_schema == 1, header.native_feed == app.rawValue, header.catalog_version > 0 else {
            throw CatalogUpdateError.incompatible
        }
        self.app = app
        signedData = signed
        version = header.catalog_version
        etag = "\"" + SHA256.hash(data: body).map { String(format: "%02x", $0) }.joined() + "\""
    }
}

/// One updater per profile. Call at launch, on return to Models and periodically
/// while running. Applications finish their typed validation before committing.
public actor CatalogUpdates {
    public nonisolated let cacheURL: URL
    private nonisolated let app: CatalogApp
    private nonisolated let testKey: Data?
    private let fetch: @Sendable (URLRequest) async throws -> Data?
    private var pending: Task<CatalogRelease?, Error>?
    private var nextCheck: ContinuousClock.Instant?
    private var bundledValidator: (version: Int, etag: String)?

    public init(app: CatalogApp, cacheURL: URL) {
        self.app = app
        self.cacheURL = cacheURL
        testKey = nil
        fetch = Self.fetch
    }

    init(app: CatalogApp, cacheURL: URL, key: Data,
         fetch: @escaping @Sendable (URLRequest) async throws -> Data?) {
        self.app = app
        self.cacheURL = cacheURL
        self.testKey = key
        self.fetch = fetch
    }

    private nonisolated func verify(_ signed: Data, after baseline: Int = 0) throws -> CatalogRelease {
        try CatalogRelease(signed, app: app, publicKey: testKey ?? CatalogRelease.publicKey(), after: baseline)
    }

    /// A bundled revision always wins a tie, including after an app upgrade.
    public nonisolated func cached(after baseline: Int) throws -> CatalogRelease? {
        guard FileManager.default.fileExists(atPath: cacheURL.path) else { return nil }
        let file = try FileHandle(forReadingFrom: cacheURL)
        defer { try? file.close() }
        do {
            return try verify(file.read(upToCount: CatalogRelease.maxBody + 65) ?? Data(), after: baseline)
        } catch CatalogUpdateError.stale {
            return nil
        }
    }

    /// An explicit refresh skips the automatic retry interval, but still joins an
    /// in-flight request and revalidates the current release with its ETag.
    public func check(after baseline: Int, current: CatalogRelease?, manual: Bool = false) async throws -> CatalogRelease? {
        if let current, current.app != app { throw CatalogUpdateError.incompatible }
        let minimum = max(baseline, current?.version ?? 0)
        if let pending {
            let result = try await pending.value
            return (result?.version ?? 0) > minimum ? result : nil
        }
        if !manual, let nextCheck, ContinuousClock.now < nextCheck { return nil }
        let task = Task<CatalogRelease?, Error> {
            var request = URLRequest(url: app.endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
            let etag = current?.etag ?? (bundledValidator?.version == baseline ? bundledValidator?.etag : nil)
            if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
            guard let bytes = try await fetch(request) else {
                guard etag != nil else { throw URLError(.badServerResponse) }
                return nil
            }
            let release = try verify(bytes)
            guard release.version >= minimum else { throw CatalogUpdateError.stale }
            if release.version == baseline { bundledValidator = (baseline, release.etag) }
            return release.version > minimum ? release : nil
        }
        pending = task
        defer { pending = nil }
        do {
            let release = try await task.value
            nextCheck = .now.advanced(by: .seconds(15 * 60))
            return release
        } catch {
            nextCheck = .now.advanced(by: .seconds(5 * 60))
            throw error
        }
    }

    /// Fritz's separate Rust process validates and promotes the staged file.
    /// In-process hosts save the file after the runtime accepts the release.
    public func save(_ release: CatalogRelease, staging: Bool = false) throws {
        guard release.app == app else { throw CatalogUpdateError.incompatible }
        if let prior = try? cached(after: 0), prior.version > release.version {
            throw CatalogUpdateError.stale
        }
        let url = staging ? cacheURL.appendingPathExtension("pending") : cacheURL
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try release.signedData.write(to: url, options: .atomic)
    }

    private static func fetch(_ request: URLRequest) async throws -> Data? {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 30
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.url == request.url else {
            throw URLError(.badServerResponse)
        }
        if http.statusCode == 304 { return nil }
        guard http.statusCode == 200 else { throw URLError(.badServerResponse) }
        guard let header = http.value(forHTTPHeaderField: "X-Catalog-Signature"),
              var data = Data(base64Encoded: header), data.count == 64 else {
            throw CatalogUpdateError.invalidSignature
        }
        guard http.expectedContentLength <= CatalogRelease.maxBody else { throw CatalogUpdateError.tooLarge }
        // Enforce the limit on the decoded stream too, including compressed,
        // chunked responses and servers without a Content-Length header.
        for try await byte in bytes {
            guard data.count < CatalogRelease.maxBody + 64 else { throw CatalogUpdateError.tooLarge }
            data.append(byte)
        }
        return data
    }
}
