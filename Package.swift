// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "ModelCatalog",
    platforms: [.macOS(.v13), .iOS(.v16)],
    products: [
        .library(name: "ModelCatalog", targets: ["ModelCatalog"]),
        .library(name: "ModelCatalogUpdates", targets: ["ModelCatalogUpdates"]),
        .library(name: "ModelCatalogTypes", targets: ["ModelCatalogTypes"])
    ],
    targets: [
        .target(name: "ModelCatalogTypes"),
        .target(name: "ModelCatalogUpdates",
                resources: [.copy("../ModelCatalog/v1.sql"), .copy("catalog-key.bin"),
                            .copy("native.sql"), .copy("chat-fields.json")]),
        .target(name: "ModelCatalog", dependencies: ["ModelCatalogTypes", "ModelCatalogUpdates"],
                exclude: ["v1.sql"], resources: [.copy("catalog-v2.sqlite")]),
        .testTarget(name: "ModelCatalogTests", dependencies: ["ModelCatalog", "ModelCatalogTypes", "ModelCatalogUpdates"],
                    path: "tests/ModelCatalogTests")
    ]
)
